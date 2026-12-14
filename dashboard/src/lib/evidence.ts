import { create } from "zustand"
import { getAddress, isAddressEqual, keccak256 } from "viem"

import { ACTIVATION, STANDARD_CONTRACTS } from "./chain"
import { hexToBig, hexToNum, rpcBatch, toHex } from "./rpc"
import { SIGNATURES, selectorOf } from "./spec"

/**
 * Every claim in docs/EVIDENCE.md, re-read from the chain in the visitor's browser.
 * A claim passes only when the live read equals what the document recorded.
 */

export type Claim = {
  id: string
  group: "Activation" | "Standard contracts" | "Selectors"
  claim: string
  recorded: string
  live: string | null
  ok: boolean | null
}

type Tx = { type: string; from: string; to: string; authorizationList?: { address: string; chainId: string }[] }
type Receipt = { status: string; blockNumber: string; gasUsed: string }

const before = toHex(ACTIVATION.block - 1)
const at = toHex(ACTIVATION.block)
const n = (x: number) => x.toLocaleString("en-US")
const bytes = (code: string) => (code === "0x" ? 0 : (code.length - 2) / 2)

export async function verifyEvidence(): Promise<Claim[]> {
  const reqs = [
    { method: "eth_getTransactionByHash", params: [ACTIVATION.tx] },
    { method: "eth_getTransactionReceipt", params: [ACTIVATION.tx] },
    { method: "eth_getCode", params: [ACTIVATION.account, "latest"] },
    { method: "eth_getTransactionCount", params: [ACTIVATION.account, before] },
    { method: "eth_getTransactionCount", params: [ACTIVATION.account, at] },
    { method: "eth_getBalance", params: [ACTIVATION.account, before] },
    { method: "eth_getBalance", params: [ACTIVATION.account, at] },
    { method: "eth_getBalance", params: [ACTIVATION.account, "latest"] },
    { method: "eth_getTransactionCount", params: [ACTIVATION.account, "latest"] },
    ...STANDARD_CONTRACTS.map((c) => ({ method: "eth_getCode", params: [c.address, "latest"] })),
  ]
  const out = await rpcBatch<unknown[]>(reqs, 20_000)
  const [tx, receipt, code, n0, n1, b0, b1, bNow, nNow] = out as [Tx, Receipt, string, string, string, string, string, string, string]
  const codes = out.slice(9) as string[]

  const claims: Claim[] = [
    {
      id: "type",
      group: "Activation",
      claim: "The activation is a type-0x04 transaction with one authorization",
      recorded: "type 0x4, 1 authorization",
      live: tx ? `type ${tx.type}, ${tx.authorizationList?.length ?? 0} authorization${tx.authorizationList?.length === 1 ? "" : "s"}` : "not found",
      ok: !!tx && tx.type === "0x4" && tx.authorizationList?.length === 1,
    },
    {
      id: "relayer",
      group: "Activation",
      claim: "A relayer sent it and paid its gas",
      recorded: ACTIVATION.relayer,
      live: tx?.from ?? "not found",
      ok: !!tx && isAddressEqual(getAddress(tx.from), getAddress(ACTIVATION.relayer)),
    },
    {
      id: "receipt",
      group: "Activation",
      claim: "It succeeded in block 31,872,311",
      recorded: `status 0x1, block ${n(ACTIVATION.block)}, ${n(ACTIVATION.gasUsed)} gas`,
      live: receipt ? `status ${receipt.status}, block ${n(hexToNum(receipt.blockNumber))}, ${n(hexToNum(receipt.gasUsed))} gas` : "not found",
      ok: !!receipt && receipt.status === "0x1" && hexToNum(receipt.blockNumber) === ACTIVATION.block && hexToNum(receipt.gasUsed) === ACTIVATION.gasUsed,
    },
    {
      id: "code",
      group: "Activation",
      claim: "The account's code is a delegation designator",
      recorded: ACTIVATION.code,
      live: code,
      ok: code.toLowerCase() === ACTIVATION.code,
    },
    {
      id: "nonce",
      group: "Activation",
      claim: "The account went from nonce 0 to 1",
      recorded: "0 → 1",
      live: `${hexToNum(n0)} → ${hexToNum(n1)}`,
      ok: hexToNum(n0) === 0 && hexToNum(n1) === 1,
    },
    {
      id: "balance",
      group: "Activation",
      claim: "It held no PHRS before or after",
      recorded: "0 → 0 wei",
      live: `${hexToBig(b0).toString()} → ${hexToBig(b1).toString()} wei`,
      ok: hexToBig(b0) === 0n && hexToBig(b1) === 0n,
    },
    {
      id: "today",
      group: "Activation",
      claim: "Still 0 PHRS and nonce 1 today",
      recorded: "0 wei, nonce 1",
      live: `${hexToBig(bNow).toString()} wei, nonce ${hexToNum(nNow)}`,
      ok: hexToBig(bNow) === 0n && hexToNum(nNow) === 1,
    },
    ...STANDARD_CONTRACTS.map((c, i) => ({
      id: c.address,
      group: "Standard contracts" as const,
      claim: c.recorded === 0 ? `${c.name} is not deployed` : `${c.name} is deployed`,
      recorded: `${n(c.recorded)} bytes`,
      live: `${n(bytes(codes[i]))} bytes`,
      ok: bytes(codes[i]) === c.recorded,
    })),
    ...(
      [
        [SIGNATURES.willPay, "0x1e0cf379"],
        [SIGNATURES.execute, "0xe9ae5c53"],
        [SIGNATURES.approve, "0x095ea7b3"],
        [SIGNATURES.deposit, "0x6e553f65"],
        [SIGNATURES.swap, "0x38ed1739"],
      ] as const
    ).map(([sig, sel]) => ({
      id: sig,
      group: "Selectors" as const,
      claim: sig.split("(")[0],
      recorded: sel,
      live: selectorOf(sig),
      ok: selectorOf(sig) === sel,
    })),
  ]
  return claims
}

type EvidenceState = {
  claims: Claim[] | null
  error: string | null
  checkedAt: Date | null
  running: boolean
  run: () => Promise<void>
}

export const useEvidence = create<EvidenceState>((set, get) => ({
  claims: null,
  error: null,
  checkedAt: null,
  running: false,
  run: async () => {
    if (get().running) return
    set({ running: true })
    try {
      set({ claims: await verifyEvidence(), error: null, checkedAt: new Date() })
    } catch (e) {
      set({ error: (e as Error).message })
    } finally {
      set({ running: false })
    }
  },
}))

/** keccak256 of an address's runtime code, the value the sponsor would pin. */
export async function codehashOf(address: string) {
  const [code] = await rpcBatch<[string]>([{ method: "eth_getCode", params: [address, "latest"] }])
  return { code, hash: code === "0x" ? null : keccak256(code as `0x${string}`) }
}
