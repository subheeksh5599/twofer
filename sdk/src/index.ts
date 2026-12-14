// Twofer SDK: activate an account, build a recipe batch, preflight it against the deployed sponsor,
// and send it as one Pharos type-0x53 sponsored transaction.
// Plain TypeScript with erasable types only, so Node 22.6+ runs it directly.

import {
  concat,
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  fromRlp,
  getAddress,
  hexToBigInt,
  http,
  keccak256,
  numberToHex,
  parseAbi,
  recoverAddress,
  stringToHex,
  toRlp,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem"
import type { PrivateKeyAccount } from "viem/accounts"

export const CHAIN_ID = 688689
export const RPC_URL = "https://atlantic.dplabs-internal.com"
export const EXPLORER = "https://atlantic.pharosscan.xyz"

export const atlantic = defineChain({
  id: CHAIN_ID,
  name: "Pharos Atlantic",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "Pharosscan", url: EXPLORER } },
})

/** Reason codes returned by TwoferSponsor.check(), in the contract's order. */
export const REASONS = [
  "Approved",
  "SenderMismatch",
  "WrongChain",
  "Paused",
  "BadCall",
  "GasAboveCap",
  "NotAllowed",
  "UnknownExecutor",
  "BadMode",
  "InnerValue",
  "ForbiddenTarget",
  "NotInRecipe",
  "ArgumentRefused",
  "InsufficientQuota",
] as const
export type Reason = (typeof REASONS)[number]

export const RECIPES = ["approve-swap-v1", "approve-deposit-v1", "approve-permit2-v1"] as const
export type RecipeId = (typeof RECIPES)[number]

/** ERC-7821 single batch, no opData. */
export const SINGLE_BATCH: Hex = "0x0100000000000000000000000000000000000000000000000000000000000000"

export type Call = { to: Address; value: bigint; data: Hex }

const SPONSOR_ABI = parseAbi([
  "function check((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) view returns (uint8 reason, uint256 reserveWei, uint8 step, uint8 arg)",
  "function quota(address) view returns (uint256)",
  "function maxGasPerTx() view returns (uint64)",
])
const EXECUTOR_ABI = parseAbi(["function execute(bytes32 mode, bytes executionData) payable"])
const ERC20_ABI = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"])
const SWAP_ABI = parseAbi([
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])",
])
const VAULT_ABI = parseAbi(["function deposit(uint256 assets, address receiver) returns (uint256)"])

// ------------------------------------------------------------------ building

/** payerData names the recipe: its id as one bytes32 word. */
export const payerDataFor = (recipe: RecipeId): Hex => stringToHex(recipe, { size: 32 })

/** The execute(bytes32,bytes) call an account makes to itself. */
export function executeData(calls: Call[], mode: Hex = SINGLE_BATCH): Hex {
  const executionData = encodeAbiParameters(
    [{ type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }],
    [calls],
  )
  return encodeFunctionData({ abi: EXECUTOR_ABI, functionName: "execute", args: [mode, executionData] })
}

export const recipes = {
  /** approve exactly amountIn to the router, then swap with the output sent back to the sender. */
  approveSwap(p: { tokenIn: Address; tokenOut: Address; router: Address; amountIn: bigint; minOut: bigint; sender: Address; deadline: bigint }): Call[] {
    return [
      { to: p.tokenIn, value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [p.router, p.amountIn] }) },
      {
        to: p.router,
        value: 0n,
        data: encodeFunctionData({ abi: SWAP_ABI, functionName: "swapExactTokensForTokens", args: [p.amountIn, p.minOut, [p.tokenIn, p.tokenOut], p.sender, p.deadline] }),
      },
    ]
  },
  /** approve exactly assets to the vault, then deposit with the shares going to the sender. */
  approveDeposit(p: { asset: Address; vault: Address; assets: bigint; sender: Address }): Call[] {
    return [
      { to: p.asset, value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [p.vault, p.assets] }) },
      { to: p.vault, value: 0n, data: encodeFunctionData({ abi: VAULT_ABI, functionName: "deposit", args: [p.assets, p.sender] }) },
    ]
  },
  /** A plain account's only sponsored call: approve Permit2. */
  approvePermit2(p: { token: Address; permit2: Address; amount: bigint }): Call {
    return { to: p.token, value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [p.permit2, p.amount] }) }
  },
}

// ------------------------------------------------------------------ the 0x53 envelope

export type SponsoredTx = {
  chainId: bigint
  nonce: bigint
  maxPriorityFeePerGas: bigint
  maxFeePerGas: bigint
  gasLimit: bigint
  to: Address
  value: bigint
  data: Hex
  payer: Address
  payerData: Hex
}

// RLP integers are minimal: 0 is the empty string and r/s lose their leading zero bytes.
const rlpUint = (v: bigint): Hex => (v === 0n ? "0x" : numberToHex(v))
const fields = (tx: SponsoredTx): Hex[] | (Hex | Hex[])[] => [
  rlpUint(tx.chainId),
  rlpUint(tx.nonce),
  rlpUint(tx.maxPriorityFeePerGas),
  rlpUint(tx.maxFeePerGas),
  rlpUint(tx.gasLimit),
  getAddress(tx.to).toLowerCase() as Hex,
  rlpUint(tx.value),
  tx.data,
  [],
  getAddress(tx.payer).toLowerCase() as Hex,
  tx.payerData,
]

/** The hash the sender signs. Only the sender signs a contract-payer 0x53. */
export const sponsoredDigest = (tx: SponsoredTx): Hex => keccak256(concat(["0x53", toRlp(fields(tx) as never)]))

export async function signSponsored(account: PrivateKeyAccount, tx: SponsoredTx): Promise<{ raw: Hex; hash: Hex }> {
  const sig = await account.sign({ hash: sponsoredDigest(tx) })
  const r = hexToBigInt(`0x${sig.slice(2, 66)}`)
  const s = hexToBigInt(`0x${sig.slice(66, 130)}`)
  const v = parseInt(sig.slice(130, 132), 16)
  const yParity = BigInt(v >= 27 ? v - 27 : v)
  const raw = concat(["0x53", toRlp([...fields(tx), rlpUint(yParity), rlpUint(r), rlpUint(s)] as never)])
  return { raw, hash: keccak256(raw) }
}

/** Decode a raw 0x53 and recover who signed it. */
export async function decodeSponsored(raw: Hex): Promise<SponsoredTx & { sender: Address }> {
  if (!raw.startsWith("0x53")) throw new Error("not a type-0x53 transaction")
  const f = fromRlp(`0x${raw.slice(4)}`, "hex") as Hex[]
  if (f.length !== 14) throw new Error(`expected 14 fields, got ${f.length}`)
  const big = (h: Hex) => (h === "0x" ? 0n : hexToBigInt(h))
  const tx: SponsoredTx = {
    chainId: big(f[0]),
    nonce: big(f[1]),
    maxPriorityFeePerGas: big(f[2]),
    maxFeePerGas: big(f[3]),
    gasLimit: big(f[4]),
    to: getAddress(f[5]),
    value: big(f[6]),
    data: f[7],
    payer: getAddress(f[9]),
    payerData: f[10],
  }
  const pad = (h: Hex) => `0x${(h === "0x" ? "" : h.slice(2)).padStart(64, "0")}` as Hex
  const sender = await recoverAddress({ hash: sponsoredDigest(tx), signature: { r: pad(f[12]), s: pad(f[13]), yParity: Number(big(f[11])) } })
  return { ...tx, sender }
}

// ------------------------------------------------------------------ the client

export type TwoferConfig = { sponsor: Address; executor: Address; client?: PublicClient }

export type Preflight = { reason: Reason; code: number; reserveWei: bigint; step: number | null; arg: number | null; ok: boolean }

export class TwoferRefused extends Error {
  readonly preflight: Preflight
  constructor(preflight: Preflight) {
    super(`TwoferSponsor would refuse: ${preflight.code} ${preflight.reason}${preflight.step !== null ? ` at inner call ${preflight.step}` : ""}${preflight.arg !== null ? `, argument ${preflight.arg}` : ""}`)
    this.preflight = preflight
  }
}

export function createTwofer(config: TwoferConfig) {
  const client = config.client ?? (createPublicClient({ chain: atlantic, transport: http(RPC_URL, { retryCount: 4, retryDelay: 700 }) }) as PublicClient)
  const sponsor = getAddress(config.sponsor)
  const executor = getAddress(config.executor)

  /** Does the account's code point at the pinned executor? */
  async function isActivated(account: Address): Promise<boolean> {
    const code = await client.getCode({ address: account })
    return (code ?? "0x").toLowerCase() === `0xef0100${executor.slice(2)}`.toLowerCase()
  }

  /** EIP-7702: the account signs an authorization to the executor; the relayer sends and pays for it. */
  async function activate(p: { account: PrivateKeyAccount; relayer: WalletClient }): Promise<Hex | null> {
    if (await isActivated(p.account.address)) return null
    const nonce = await client.getTransactionCount({ address: p.account.address })
    const authorization = await p.account.signAuthorization({ contractAddress: executor, chainId: CHAIN_ID, nonce })
    const block = await client.getBlock()
    const fee = (block.baseFeePerGas ?? 1_000_000_000n) * 2n
    const hash = await p.relayer.sendTransaction({
      account: p.relayer.account!,
      chain: atlantic,
      to: p.account.address,
      data: "0x",
      authorizationList: [authorization],
      gas: 80_000n,
      maxFeePerGas: fee,
      maxPriorityFeePerGas: 0n,
    })
    await client.waitForTransactionReceipt({ hash })
    return hash
  }

  /** The sponsor's own answer for this exact transaction: check() as an eth_call from the sender. */
  async function preflight(p: { sender: Address; to: Address; data: Hex; recipe: RecipeId; gasLimit: bigint; maxFeePerGas: bigint; nonce?: bigint }): Promise<Preflight> {
    const nonce = p.nonce ?? BigInt(await client.getTransactionCount({ address: p.sender }))
    const { data } = await client.call({
      account: p.sender,
      to: sponsor,
      data: encodeFunctionData({
        abi: SPONSOR_ABI,
        functionName: "check",
        args: [{ chainId: BigInt(CHAIN_ID), sender: p.sender, nonce, gasLimit: p.gasLimit, maxFeePerGas: p.maxFeePerGas, effectivePriorityFeePerGas: 0n, calls: [{ to: p.to, value: 0n, data: p.data }], payerData: payerDataFor(p.recipe) }],
      }),
    })
    const [code, reserveWei, step, arg] = (await import("viem")).decodeFunctionResult({ abi: SPONSOR_ABI, functionName: "check", data: data! }) as readonly [number, bigint, number, number]
    return { reason: REASONS[code] ?? (`Unknown(${code})` as Reason), code, reserveWei, step: step === 255 ? null : step, arg: arg === 255 ? null : arg, ok: code === 0 }
  }

  /**
   * Preflight, then sign and send the batch as one 0x53 paid by TwoferSponsor.
   * Refuses to send anything the sponsor would decline. A decline costs the sender gas, so it never gets that far.
   */
  async function send(p: { account: PrivateKeyAccount; calls: Call[]; recipe: RecipeId; gasLimit?: bigint; maxFeePerGas?: bigint; payer?: Address }): Promise<{ hash: Hex; preflight: Preflight }> {
    const block = await client.getBlock()
    const maxFeePerGas = p.maxFeePerGas ?? block.baseFeePerGas ?? 1_000_000_000n
    const gasLimit = p.gasLimit ?? 300_000n
    const nonce = BigInt(await client.getTransactionCount({ address: p.account.address }))
    const data = executeData(p.calls)
    const payer = getAddress(p.payer ?? sponsor)
    let pf: Preflight = { reason: "Approved", code: 0, reserveWei: gasLimit * maxFeePerGas, step: null, arg: null, ok: true }
    if (payer === sponsor) {
      pf = await preflight({ sender: p.account.address, to: p.account.address, data, recipe: p.recipe, gasLimit, maxFeePerGas, nonce })
      if (!pf.ok) throw new TwoferRefused(pf)
    }
    const { raw } = await signSponsored(p.account, { chainId: BigInt(CHAIN_ID), nonce, maxPriorityFeePerGas: 0n, maxFeePerGas, gasLimit, to: p.account.address, value: 0n, data, payer, payerData: payer === sponsor ? payerDataFor(p.recipe) : "0x" })
    const hash = (await client.request({ method: "eth_sendRawTransaction", params: [raw] } as never)) as Hex
    return { hash, preflight: pf }
  }

  return { client, sponsor, executor, isActivated, activate, preflight, send, quota: (a: Address) => client.readContract({ address: sponsor, abi: SPONSOR_ABI, functionName: "quota", args: [a] }) }
}
