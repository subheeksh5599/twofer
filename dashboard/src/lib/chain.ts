import { formatUnits, getAddress, isAddress } from "viem"

import { hexToBig, hexToNum, rpc, rpcBatch } from "./rpc"

/** Standard contracts Twofer relies on, with the code size docs/EVIDENCE.md recorded. */
export const STANDARD_CONTRACTS = [
  { name: "Permit2", address: "0x000000000022D473030F116dDEE9F6B43aC78BA3", recorded: 9152 },
  { name: "Multicall3", address: "0xcA11bde05977b3631167028862bE2a173976CA11", recorded: 3808 },
  { name: "EntryPoint v0.7", address: "0x0000000071727De22E5E9d8BAf0edAc6f37da032", recorded: 16035 },
  { name: "CREATE2 deployer", address: "0x4e59b44847b379578588920cA78FbF26c0B4956C", recorded: 69 },
  { name: "CREATE2 deployer (alternate)", address: "0x914d7Fec6aaC8cd542e72Bca78B30650d45643d7", recorded: 69 },
  { name: "Simple7702Account (reference)", address: "0x4Cd241E8d1510e30b2076397afc7508Ae59C66c9", recorded: 0 },
] as const

export const PERMIT2 = STANDARD_CONTRACTS[0].address

/** The third-party type-0x04 transaction that activated a never-funded account. */
export const ACTIVATION = {
  tx: "0x5fce28cdd2c1a5da58cf7a134b3d35d12e5389bd97573159ef1784285ca404ef",
  account: "0x58422D77a897F0372ce441EBF72E79120679A25d",
  relayer: "0x9074d663d93f3f0b29d3c817c17b94b2d8ce7fe8",
  block: 31_872_311,
  gasUsed: 110_563,
  code: "0xef0100b1ee3cc528fa525b304562549b7716429a0937d5",
} as const

export type CodeKind =
  | { kind: "empty" }
  | { kind: "delegated"; delegate: `0x${string}` }
  | { kind: "contract"; bytes: number }

/** Sender code decides the willPay path: empty, a 23-byte 0xef0100 designator, or neither. */
export function classifyCode(code: string): CodeKind {
  const c = code.toLowerCase()
  if (c === "0x" || c === "") return { kind: "empty" }
  if (c.startsWith("0xef0100") && c.length === 2 + 46) return { kind: "delegated", delegate: getAddress("0x" + c.slice(8)) }
  return { kind: "contract", bytes: (c.length - 2) / 2 }
}

export type AccountRead = {
  address: `0x${string}`
  code: string
  codeKind: CodeKind
  nonce: number
  balanceWei: bigint
  block: number
}

export async function readAccount(addr: string): Promise<AccountRead> {
  if (!isAddress(addr)) throw new Error("That is not a 20-byte hex address")
  const address = getAddress(addr)
  const [code, nonce, balance, block] = await rpcBatch<[string, string, string, string]>([
    { method: "eth_getCode", params: [address, "latest"] },
    { method: "eth_getTransactionCount", params: [address, "latest"] },
    { method: "eth_getBalance", params: [address, "latest"] },
    { method: "eth_blockNumber", params: [] },
  ])
  return { address, code, codeKind: classifyCode(code), nonce: hexToNum(nonce), balanceWei: hexToBig(balance), block: hexToNum(block) }
}

export const formatPhrs = (wei: bigint, digits = 6) => {
  const s = formatUnits(wei, 18)
  const [i, f = ""] = s.split(".")
  const frac = f.slice(0, digits).replace(/0+$/, "")
  return `${Number(i).toLocaleString("en-US")}${frac ? "." + frac : ""} PHRS`
}

export const formatGwei = (wei: bigint) => `${Number(formatUnits(wei, 9)).toLocaleString("en-US", { maximumFractionDigits: 2 })} gwei`

export const short = (h: string, a = 6, b = 4) => (h.length > a + b + 2 ? `${h.slice(0, a)}…${h.slice(-b)}` : h)

export type Head = { number: number; timestamp: number; gasPrice: bigint; chainId: number; txCount: number }

export async function readHead(): Promise<Head> {
  const [block, gasPrice, chainId] = await rpcBatch<[{ number: string; timestamp: string; transactions: unknown[] }, string, string]>([
    { method: "eth_getBlockByNumber", params: ["latest", false] },
    { method: "eth_gasPrice", params: [] },
    { method: "eth_chainId", params: [] },
  ])
  return {
    number: hexToNum(block.number),
    timestamp: hexToNum(block.timestamp),
    gasPrice: hexToBig(gasPrice),
    chainId: hexToNum(chainId),
    txCount: block.transactions.length,
  }
}

export type RawTx = { hash: string; type: string; from: string; to: string | null; blockNumber: string }

/** Transaction types in the last `n` blocks, read as raw JSON so unknown types (0x53) survive. */
export async function scanRecent(head: number, n: number) {
  type Block = { number: string; timestamp: string; transactions: RawTx[] } | null
  const reqs = Array.from({ length: n }, (_, i) => ({ method: "eth_getBlockByNumber", params: ["0x" + (head - i).toString(16), true] }))
  const blocks: Block[] = []
  // small batches, one after another, so a scan never trips the node's rate limit
  for (let i = 0; i < reqs.length; i += 25) blocks.push(...(await rpcBatch<Block[]>(reqs.slice(i, i + 25), 20_000)))
  const byType = new Map<string, number>()
  const special: RawTx[] = []
  let first = Infinity
  let last = 0
  for (const b of blocks) {
    if (!b) continue
    const t = hexToNum(b.timestamp)
    first = Math.min(first, t)
    last = Math.max(last, t)
    for (const tx of b.transactions) {
      byType.set(tx.type, (byType.get(tx.type) ?? 0) + 1)
      if (tx.type === "0x4" || tx.type === "0x53") special.push(tx)
    }
  }
  return { from: head - n + 1, to: head, seconds: last - first, byType, special }
}

export { rpc }
