import { useSyncExternalStore } from "react"
import { createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from "viem"
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts"
import { atlantic, CHAIN_ID, executeData, payerDataFor, RPC_URL, signSponsored, type Call, type RecipeId } from "@twofer/sdk"

import { DEPLOYMENT } from "./deployment"
import { rpc, rpcBatch } from "./rpc"
import { SPONSOR_ABI } from "./sponsor"
import { waitReceipt } from "./wallet"

/**
 * The Twofer account: an EIP-7702 account whose signer lives in this browser.
 * Browser wallets cannot yet sign a 7702 delegation to third-party code or a Pharos 0x53 envelope,
 * so the console keeps this signer itself. It never holds funds you care about: it is a testnet
 * account that only ever runs recipe batches.
 */

const KEY = "twofer.account.v1"

type S = { account: PrivateKeyAccount | null }
let s: S = { account: null }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function load() {
  const pk = typeof localStorage !== "undefined" ? (localStorage.getItem(KEY) as Hex | null) : null
  s = { account: pk ? privateKeyToAccount(pk) : null }
}
load()

export function useTwoferAccount() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => s.account,
  )
}

export function createAccount() {
  localStorage.setItem(KEY, generatePrivateKey())
  load()
  emit()
}

export function forgetAccount() {
  localStorage.removeItem(KEY)
  load()
  emit()
}

/** For moving the account to another browser. Shown only after an explicit click. */
export const exportKey = () => localStorage.getItem(KEY)

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"])

export type AccountState = {
  address: Address
  delegated: boolean
  code: Hex
  nonce: number
  phrs: bigint
  tin: bigint
  tout: bigint
  allowanceToRouter: bigint
  allowanceToVault: bigint
  vaultShares: bigint
  quota: bigint
  nextDripAt: number
}

export async function readAccountState(address: Address): Promise<AccountState> {
  const call = (to: Address, data: Hex) => ({ method: "eth_call", params: [{ to, data }, "latest"] })
  const enc = (fn: "balanceOf" | "allowance", args: readonly unknown[]) => encodeFunctionData({ abi: ERC20, functionName: fn, args } as never)
  const [code, nonce, phrs, tin, tout, aRouter, aVault, shares, quota, lastDrip] = await rpcBatch<Hex[]>([
    { method: "eth_getCode", params: [address, "latest"] },
    { method: "eth_getTransactionCount", params: [address, "latest"] },
    { method: "eth_getBalance", params: [address, "latest"] },
    call(DEPLOYMENT.tokenIn, enc("balanceOf", [address])),
    call(DEPLOYMENT.tokenOut, enc("balanceOf", [address])),
    call(DEPLOYMENT.tokenIn, enc("allowance", [address, DEPLOYMENT.router])),
    call(DEPLOYMENT.tokenIn, enc("allowance", [address, DEPLOYMENT.vault])),
    call(DEPLOYMENT.vault, enc("balanceOf", [address])),
    call(DEPLOYMENT.sponsor, encodeFunctionData({ abi: SPONSOR_ABI, functionName: "quota", args: [address] })),
    call(DEPLOYMENT.faucet, encodeFunctionData({ abi: FAUCET_ABI, functionName: "lastDrip", args: [address] })),
  ])
  const last = Number(BigInt(lastDrip))
  return {
    address,
    code,
    delegated: code.toLowerCase() === `0xef0100${DEPLOYMENT.executor.slice(2)}`.toLowerCase(),
    nonce: Number(BigInt(nonce)),
    phrs: BigInt(phrs),
    tin: BigInt(tin),
    tout: BigInt(tout),
    allowanceToRouter: BigInt(aRouter),
    allowanceToVault: BigInt(aVault),
    vaultShares: BigInt(shares),
    quota: BigInt(quota),
    nextDripAt: last === 0 ? 0 : last + 3600,
  }
}

export const FAUCET_ABI = parseAbi(["function drip(address to)", "function lastDrip(address) view returns (uint256)"])

/** Gas the account needs for its one self-paid activation transaction, with room to spare. */
export const ACTIVATION_GAS = 80_000n

/**
 * EIP-7702 activation sent by the account itself: it signs an authorization to TwoferExecutor
 * (nonce + 1, because the same account sends the transaction) and pays the gas.
 */
export async function activate(account: PrivateKeyAccount) {
  const client = createWalletClient({ account, chain: atlantic, transport: http(RPC_URL) })
  const authorization = await client.signAuthorization({ contractAddress: DEPLOYMENT.executor, executor: "self" })
  const head = await rpc<{ baseFeePerGas: Hex }>("eth_getBlockByNumber", ["latest", false])
  const fee = BigInt(head.baseFeePerGas) * 2n
  const hash = await client.sendTransaction({ to: account.address, data: "0x", authorizationList: [authorization], gas: ACTIVATION_GAS, maxFeePerGas: fee, maxPriorityFeePerGas: 0n })
  return waitReceipt(hash)
}

export const PUBLIC_FAUCET_SPONSOR = "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356" as Address

/** Sign the batch as one 0x53 and hand it to the node. `payer` is TwoferSponsor unless the caller chooses the public faucet sponsor. */
export async function sendBatch(p: { account: PrivateKeyAccount; calls: Call[]; recipe: RecipeId; payer: Address; gasLimit: bigint; maxFeePerGas: bigint }) {
  const nonce = await rpc<Hex>("eth_getTransactionCount", [p.account.address, "pending"])
  const viaTwofer = p.payer.toLowerCase() === DEPLOYMENT.sponsor.toLowerCase()
  const { raw } = await signSponsored(p.account, {
    chainId: BigInt(CHAIN_ID),
    nonce: BigInt(nonce),
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: p.maxFeePerGas,
    gasLimit: p.gasLimit,
    to: p.account.address,
    value: 0n,
    data: executeData(p.calls),
    payer: p.payer,
    payerData: viaTwofer ? payerDataFor(p.recipe) : "0x",
  })
  const hash = await rpc<Hex>("eth_sendRawTransaction", [raw], 20_000)
  return waitReceipt(hash)
}
