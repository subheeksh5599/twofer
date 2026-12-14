import { decodeEventLog, decodeFunctionResult, encodeFunctionData, hexToString, parseAbi, stringToHex, type Address, type Hex } from "viem"

import { DEPLOYMENT } from "./deployment"
import { rpc, rpcBatch } from "./rpc"

/** Reads of the deployed TwoferSponsor and its SponsorRegistry vault, straight from Atlantic. */

export const SPONSOR_ABI = parseAbi([
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function maxGasPerTx() view returns (uint64)",
  "function quota(address) view returns (uint256)",
  "function defaultQuota() view returns (uint256)",
  "function spent(address) view returns (uint256)",
  "function limitOf(address) view returns (uint256)",
  "function setPaused(bool)",
  "function setDefaultQuota(uint256)",
  "function setQuota(address,uint256)",
  "function setMaxGasPerTx(uint64)",
  "function retireRecipe(bytes32)",
  "function pinExecutor(address,bool)",
  "function setVaultMaxGasPrice(uint256)",
  "function fundVault() payable",
  "function requestVaultExit()",
  "function claimVaultExit()",
  "function setOwner(address)",
  "function pinnedCodehash(address) view returns (bytes32)",
  "function recipeCount() view returns (uint256)",
  "function recipeIds(uint256) view returns (bytes32)",
  "function getRecipe(bytes32) view returns (bool exists, bool batch, bytes32 rulesHash, uint256[] steps, uint256[][] conds)",
  "function check((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) view returns (uint8 reason, uint256 reserveWei, uint8 step, uint8 arg)",
  "event Approved(address indexed sender, uint64 nonce, bytes32 indexed recipeId, uint256 reserve, uint256 remaining, bytes32 policyHash)",
  "event RecipeSet(bytes32 indexed id, bool batch, uint256 steps, bytes32 rulesHash)",
  "event RecipeRetired(bytes32 indexed id)",
  "event QuotaSet(address indexed sender, uint256 quota)",
  "event DefaultQuotaSet(uint256 quota)",
  "event ExecutorPinned(address indexed executor, bytes32 codehash)",
  "event GasCapSet(uint64 maxGasPerTx)",
  "event PausedSet(bool paused)",
  "event OwnerChanged(address indexed owner)",
  "event VaultFunded(uint256 amount, uint256 lockedAfter)",
  "event VaultMaxGasPriceSet(uint256 maxGasPrice)",
  "event VaultExitRequested(uint256 amount)",
  "event VaultExitClaimed(uint256 amount)",
])

export const REGISTRY_ABI = parseAbi([
  "function lockedBalanceOf(address) view returns (uint256)",
  "function maxGasPriceOf(address) view returns (uint256)",
  "function withdrawalOf(address) view returns (uint256 amount, uint256 readyBlock)",
  "function getWithdrawDelayBlocks() view returns (uint256)",
  "function lockFor(address) payable",
])

type Fn = (typeof SPONSOR_ABI)[number] & { type: "function" }
type Name = Fn["name"]

const call = (to: Address, data: Hex) => ({ method: "eth_call", params: [{ to, data }, "latest"] })

export const recipeName = (id: Hex) => hexToString(id, { size: 32 }).replace(/\0+$/, "")

export type SponsorState = {
  owner: Address
  paused: boolean
  maxGasPerTx: bigint
  defaultQuota: bigint
  executorPin: Hex
  quotas: { address: Address; label: string; wei: bigint }[]
  recipes: { id: Hex; name: string; exists: boolean; batch: boolean; rulesHash: Hex; steps: number }[]
  locked: bigint
  cap: bigint
  exit: { amount: bigint; readyBlock: bigint }
  delayBlocks: bigint
}

export async function readSponsor(): Promise<SponsorState> {
  const S = DEPLOYMENT.sponsor
  const R = DEPLOYMENT.registry
  const enc = (functionName: Name, args: readonly unknown[] = []) =>
    encodeFunctionData({ abi: SPONSOR_ABI, functionName, args } as never)
  const reg = (functionName: string, args: readonly unknown[] = []) =>
    encodeFunctionData({ abi: REGISTRY_ABI, functionName, args } as never)

  const first = await rpcBatch<Hex[]>([
    call(S, enc("owner")),
    call(S, enc("paused")),
    call(S, enc("maxGasPerTx")),
    call(S, enc("pinnedCodehash", [DEPLOYMENT.executor])),
    call(S, enc("quota", [DEPLOYMENT.senderA])),
    call(S, enc("quota", [DEPLOYMENT.senderB])),
    call(S, enc("recipeCount")),
    call(R, reg("lockedBalanceOf", [S])),
    call(R, reg("maxGasPriceOf", [S])),
    call(R, reg("withdrawalOf", [S])),
    call(R, reg("getWithdrawDelayBlocks")),
    call(S, enc("defaultQuota")),
  ])
  const dec = (functionName: Name, data: Hex) => decodeFunctionResult({ abi: SPONSOR_ABI, functionName, data } as never) as unknown
  const decR = (functionName: string, data: Hex) => decodeFunctionResult({ abi: REGISTRY_ABI, functionName, data } as never) as unknown

  const count = Number(dec("recipeCount", first[6]) as bigint)
  const ids = count
    ? (await rpcBatch<Hex[]>(Array.from({ length: count }, (_, i) => call(S, enc("recipeIds", [BigInt(i)]))))).map((h) => dec("recipeIds", h) as Hex)
    : []
  const raw = ids.length ? await rpcBatch<Hex[]>(ids.map((id) => call(S, enc("getRecipe", [id])))) : []
  const recipes = raw.map((h, i) => {
    const [exists, batch, rulesHash, steps] = dec("getRecipe", h) as [boolean, boolean, Hex, bigint[], bigint[][]]
    return { id: ids[i], name: recipeName(ids[i]), exists, batch, rulesHash, steps: steps.length }
  })
  const [amount, readyBlock] = decR("withdrawalOf", first[9]) as [bigint, bigint]
  return {
    owner: dec("owner", first[0]) as Address,
    paused: dec("paused", first[1]) as boolean,
    maxGasPerTx: dec("maxGasPerTx", first[2]) as bigint,
    defaultQuota: dec("defaultQuota", first[11]) as bigint,
    executorPin: dec("pinnedCodehash", first[3]) as Hex,
    quotas: [
      { address: DEPLOYMENT.senderA, label: "Account A", wei: dec("quota", first[4]) as bigint },
      { address: DEPLOYMENT.senderB, label: "Account B", wei: dec("quota", first[5]) as bigint },
    ],
    recipes,
    locked: decR("lockedBalanceOf", first[7]) as bigint,
    cap: decR("maxGasPriceOf", first[8]) as bigint,
    exit: { amount, readyBlock },
    delayBlocks: decR("getWithdrawDelayBlocks", first[10]) as bigint,
  }
}

export type CheckCtx = {
  chainId: bigint
  sender: Address
  nonce: bigint
  gasLimit: bigint
  maxFeePerGas: bigint
  calls: { to: Address; value: bigint; data: Hex }[]
  payerData: Hex
}

/** TwoferSponsor.check() as an eth_call FROM the given caller: what the deployed contract decides. */
export async function onchainCheck(caller: Address, ctx: CheckCtx) {
  const data = encodeFunctionData({
    abi: SPONSOR_ABI,
    functionName: "check",
    args: [{ ...ctx, effectivePriorityFeePerGas: 0n }],
  })
  const out = await rpc<Hex>("eth_call", [{ from: caller, to: DEPLOYMENT.sponsor, data }, "latest"])
  const [reason, reserveWei, step, arg] = decodeFunctionResult({ abi: SPONSOR_ABI, functionName: "check", data: out }) as [number, bigint, number, number]
  return { reason, reserveWei, step: step === 255 ? null : step, arg: arg === 255 ? null : arg }
}

/** payerData is the recipe id as one bytes32 word. */
export const payerDataFor = (recipe: string) => stringToHex(recipe, { size: 32 })

export type SponsorEvent = {
  name: string
  block: number
  tx: Hex
  args: Record<string, unknown>
}

type RawLog = { topics: [Hex, ...Hex[]]; data: Hex; blockNumber: Hex; transactionHash: Hex }

/** Every event the sponsor emitted since deployment, newest first. */
export async function sponsorEvents(fromBlock: number, toBlock: number): Promise<SponsorEvent[]> {
  const out: SponsorEvent[] = []
  const STEP = 9_000
  for (let from = fromBlock; from <= toBlock; from += STEP + 1) {
    const to = Math.min(toBlock, from + STEP)
    const logs = await rpc<RawLog[]>("eth_getLogs", [{ address: DEPLOYMENT.sponsor, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }], 20_000)
    for (const l of logs) {
      try {
        const d = decodeEventLog({ abi: SPONSOR_ABI, topics: l.topics, data: l.data })
        out.push({ name: d.eventName, block: parseInt(l.blockNumber, 16), tx: l.transactionHash, args: (d.args ?? {}) as Record<string, unknown> })
      } catch {
        // not one of ours
      }
    }
  }
  return out.reverse()
}
