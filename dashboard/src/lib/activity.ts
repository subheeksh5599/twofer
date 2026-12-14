import { decodeFunctionResult, encodeFunctionData, getAddress, stringToHex, type Address, type Hex } from "viem"

const RECIPE_IDS = ["approve-swap-v1", "approve-deposit-v1", "approve-permit2-v1"] as const

import { DEPLOYMENT } from "./deployment"
import { rpc, rpcBatch } from "./rpc"
import { recipeName, SPONSOR_ABI, sponsorEvents } from "./sponsor"
import { REASONS } from "./spec"

const hexNum = (h: string | null | undefined) => (h ? Number(BigInt(h)) : 0)
const hexBig = (h: string | null | undefined) => (h ? BigInt(h) : 0n)

type RawTx = {
  hash: Hex
  type: string
  from: Address
  to: Address | null
  nonce: Hex
  gas: Hex
  maxFeePerGas?: Hex
  gasPrice?: Hex
  value: Hex
  input: Hex
  blockNumber: Hex | null
  payer?: Address
  payerData?: Hex
}
type RawReceipt = { status: Hex; gasUsed: Hex; effectiveGasPrice: Hex; blockNumber: Hex; payer?: Address }

// ------------------------------------------------------------------ sponsored activity

export type SponsoredRow = {
  block: number
  tx: Hex
  sender: Address
  recipe: string
  reservedWei: bigint
  chargedWei: bigint
  /** The batch itself ran (status 1). An approved batch can still revert; the sponsor pays either way. */
  succeeded: boolean
}

/** Every transaction TwoferSponsor approved since deployment, with what it reserved and what the chain charged. */
export async function sponsoredLog(fromBlock: number, toBlock: number): Promise<SponsoredRow[]> {
  const approved = (await sponsorEvents(fromBlock, toBlock)).filter((e) => e.name === "Approved")
  if (approved.length === 0) return []
  const receipts: RawReceipt[] = []
  for (let i = 0; i < approved.length; i += 25) {
    receipts.push(...(await rpcBatch<RawReceipt[]>(approved.slice(i, i + 25).map((e) => ({ method: "eth_getTransactionReceipt", params: [e.tx] })))))
  }
  return approved.map((e, i) => {
    const r = receipts[i]
    return {
      block: e.block,
      tx: e.tx,
      sender: getAddress(String(e.args.sender)),
      recipe: recipeName(e.args.recipeId as Hex),
      reservedWei: e.args.reserve as bigint,
      chargedWei: r ? hexBig(r.gasUsed) * hexBig(r.effectiveGasPrice) : 0n,
      succeeded: r?.status === "0x1",
    }
  })
}

export type Totals = {
  count: number
  reservedWei: bigint
  chargedWei: bigint
  reverted: number
  byRecipe: { recipe: string; count: number; chargedWei: bigint }[]
  bySender: { sender: Address; count: number; chargedWei: bigint }[]
}

export function totals(rows: SponsoredRow[]): Totals {
  const group = <K extends string>(key: (r: SponsoredRow) => K) => {
    const m = new Map<K, { count: number; chargedWei: bigint }>()
    for (const r of rows) {
      const g = m.get(key(r)) ?? { count: 0, chargedWei: 0n }
      g.count++
      g.chargedWei += r.chargedWei
      m.set(key(r), g)
    }
    return [...m.entries()].sort((a, b) => (b[1].chargedWei > a[1].chargedWei ? 1 : -1))
  }
  return {
    count: rows.length,
    reservedWei: rows.reduce((a, r) => a + r.reservedWei, 0n),
    chargedWei: rows.reduce((a, r) => a + r.chargedWei, 0n),
    reverted: rows.filter((r) => !r.succeeded).length,
    byRecipe: group((r) => r.recipe).map(([recipe, g]) => ({ recipe, ...g })),
    bySender: group((r) => r.sender).map(([sender, g]) => ({ sender: sender as Address, ...g })),
  }
}

// ------------------------------------------------------------------ vault health

/** Pharos docs give about 200 PHRS at a 10 gwei cap; the floor scales with the cap. An estimate, not a chain read. */
export const FLOOR_PHRS_PER_GWEI = 20

export type Health = { level: "ok" | "warn" | "blocked"; title: string; detail: string; floorWei: bigint | null }

export function vaultHealth(s: { paused: boolean; locked: bigint; cap: bigint; exit: { amount: bigint } }): Health {
  const floorWei = s.cap > 0n ? (s.cap * BigInt(FLOOR_PHRS_PER_GWEI) * 10n ** 18n) / 10n ** 9n : null
  if (s.exit.amount > 0n) return { level: "blocked", title: "Exit pending", detail: "The registry sponsors nothing while a withdrawal is pending.", floorWei }
  if (s.cap === 0n) return { level: "blocked", title: "No gas-price cap", detail: "Every 0x53 is refused as too expensive until the owner sets a registry cap.", floorWei }
  if (s.paused) return { level: "blocked", title: "Paused", detail: "willPay declines everything until the owner resumes it.", floorWei }
  if (floorWei !== null && s.locked < floorWei) return { level: "blocked", title: "Below the water level", detail: "The node refuses this payer’s transactions until the vault covers a full block at its cap.", floorWei }
  if (floorWei !== null && s.locked < (floorWei * 11n) / 10n) return { level: "warn", title: "Close to the water level", detail: "Less than 10% headroom above the estimated floor.", floorWei }
  return { level: "ok", title: "Can sponsor", detail: "Funded above the estimated floor, cap set, not paused, no exit pending.", floorWei }
}

// ------------------------------------------------------------------ explain a transaction

export type Explanation = {
  hash: Hex
  type: string
  sender: Address
  payer: Address | null
  payerIsTwofer: boolean
  block: number
  status: "success" | "reverted" | "pending"
  gasUsed: number
  chargedWei: bigint
  senderBalanceChangeWei: bigint | null
  /** TwoferSponsor.check() replayed from the sender at the block before inclusion. */
  replay: { code: number; reason: string; step: number | null; arg: number | null; recipe: string } | null
  /** For a transaction another payer covered without naming a recipe: the recipe under which TwoferSponsor would have paid, if any. */
  wouldPayAs: string | null
  replayError: string | null
}

export async function explainTx(hash: Hex): Promise<Explanation> {
  const [tx, rc] = await rpcBatch<[RawTx | null, RawReceipt | null]>([
    { method: "eth_getTransactionByHash", params: [hash] },
    { method: "eth_getTransactionReceipt", params: [hash] },
  ])
  if (!tx) throw new Error("No transaction with that hash on Atlantic")
  const block = hexNum(tx.blockNumber)
  const sender = getAddress(tx.from)
  const payer = tx.payer ? getAddress(tx.payer) : null
  let balanceChange: bigint | null = null
  if (block > 0) {
    const [b0, b1] = await rpcBatch<[Hex, Hex]>([
      { method: "eth_getBalance", params: [sender, "0x" + (block - 1).toString(16)] },
      { method: "eth_getBalance", params: [sender, "0x" + block.toString(16)] },
    ])
    balanceChange = BigInt(b1) - BigInt(b0)
  }
  let replay: Explanation["replay"] = null
  let replayError: string | null = null
  let wouldPayAs: string | null = null
  const replayWith = async (payerData: Hex) => {
      const data = encodeFunctionData({
        abi: SPONSOR_ABI,
        functionName: "check",
        args: [
          {
            chainId: 688689n,
            sender,
            nonce: hexBig(tx.nonce),
            gasLimit: hexBig(tx.gas),
            maxFeePerGas: hexBig(tx.maxFeePerGas ?? tx.gasPrice),
            effectivePriorityFeePerGas: 0n,
            calls: [{ to: getAddress(tx.to!), value: hexBig(tx.value), data: tx.input }],
            payerData,
          },
        ],
      })
      // the sponsor at the state the node saw: one block before inclusion
      const out = await rpc<Hex>("eth_call", [{ from: sender, to: DEPLOYMENT.sponsor, data }, "0x" + (block - 1).toString(16)])
      return decodeFunctionResult({ abi: SPONSOR_ABI, functionName: "check", data: out }) as [number, bigint, number, number]
  }
  if (tx.type === "0x53" && tx.to && block > 0) {
    try {
      const payerData = (tx.payerData ?? "0x") as Hex
      const [code, , step, arg] = await replayWith(payerData)
      replay = {
        code,
        reason: REASONS[code]?.name ?? `code ${code}`,
        step: step === 255 ? null : step,
        arg: arg === 255 ? null : arg,
        recipe: payerData.length === 66 ? recipeName(payerData) || "(none)" : "(none)",
      }
      if (code !== 0 && payer !== DEPLOYMENT.sponsor && payerData.length !== 66) {
        for (const id of RECIPE_IDS) {
          const [c] = await replayWith(stringToHex(id, { size: 32 }))
          if (c === 0) {
            wouldPayAs = id
            break
          }
        }
      }
    } catch (e) {
      replayError = (e as Error).message
    }
  }
  return {
    hash,
    type: tx.type,
    sender,
    payer,
    payerIsTwofer: payer !== null && payer === DEPLOYMENT.sponsor,
    block,
    status: rc ? (rc.status === "0x1" ? "success" : "reverted") : "pending",
    gasUsed: rc ? hexNum(rc.gasUsed) : 0,
    chargedWei: rc ? hexBig(rc.gasUsed) * hexBig(rc.effectiveGasPrice) : 0n,
    senderBalanceChangeWei: balanceChange,
    replay,
    wouldPayAs,
    replayError,
  }
}

// ------------------------------------------------------------------ export

export function download(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }))
  const a = Object.assign(document.createElement("a"), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const cell = (v: unknown) => {
  const s = typeof v === "bigint" ? v.toString() : String(v ?? "")
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv<T extends Record<string, unknown>>(rows: T[]): string {
  if (rows.length === 0) return ""
  const keys = Object.keys(rows[0])
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n") + "\n"
}

export const toJson = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2) + "\n"
