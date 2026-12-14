import { create } from "zustand"
import { getAddress, isAddressEqual, keccak256 } from "viem"

import receipts from "../../../docs/receipts/atlantic.json"
import { ACTIVATION, STANDARD_CONTRACTS } from "./chain"
import { DEPLOYMENT } from "./deployment"
import { hexToBig, hexToNum, rpcBatch, toHex } from "./rpc"
import { SIGNATURES, selectorOf } from "./spec"

/**
 * Every claim in docs/EVIDENCE.md, re-read from the chain in the visitor's browser.
 * A claim passes only when the live read equals what the document recorded.
 */

export type Claim = {
  id: string
  group: "Twofer on Atlantic" | "Activation" | "Standard contracts" | "Selectors"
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
      claim: "The account’s code is a delegation designator",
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
  return [...(await verifyDeployment()), ...claims]
}

type Receipt53 = { status: string; type: string; blockNumber: string; gasUsed: string }

/** Twofer's own contracts and transactions, as recorded in contracts/deployments and docs/receipts. */
async function verifyDeployment(): Promise<Claim[]> {
  const pp = receipts.publicPayerBatch
  const sp = receipts.selfPaid
  const contracts = [
    ["TwoferSponsor", DEPLOYMENT.sponsor],
    ["TwoferExecutor", DEPLOYMENT.executor],
    ["Test token in", DEPLOYMENT.tokenIn],
    ["Test swap", DEPLOYMENT.router],
    ["Test vault", DEPLOYMENT.vault],
  ] as const
  const allowanceData = (owner: string) => "0xdd62ed3e" + owner.slice(2).toLowerCase().padStart(64, "0") + DEPLOYMENT.router.slice(2).toLowerCase().padStart(64, "0")
  const reqs = [
    ...contracts.map(([, a]) => ({ method: "eth_getCode", params: [a, "latest"] })),
    { method: "eth_getCode", params: [DEPLOYMENT.senderA, "latest"] },
    { method: "eth_getCode", params: [DEPLOYMENT.senderB, "latest"] },
    { method: "eth_getTransactionReceipt", params: [pp.tx] },
    { method: "eth_getTransactionByHash", params: [pp.tx] },
    { method: "eth_getTransactionReceipt", params: [sp.tx] },
    { method: "eth_call", params: [{ to: DEPLOYMENT.tokenIn, data: allowanceData(pp.sender) }, "latest"] },
    { method: "eth_getBalance", params: [pp.sender, toHex(pp.block - 1)] },
    { method: "eth_getBalance", params: [pp.sender, toHex(pp.block)] },
  ]
  const out = await rpcBatch<unknown[]>(reqs, 20_000)
  const codes = out.slice(0, contracts.length) as string[]
  const [codeA, codeB, r53, t53, rSelf, allowance, balBefore, balAfter] = out.slice(contracts.length) as [string, string, Receipt53, Tx & { from: string }, Receipt53, string, string, string]
  const designator = ("0xef0100" + DEPLOYMENT.executor.slice(2)).toLowerCase()
  return [
    ...contracts.map(([name, a], i) => ({
      id: `code-${a}`,
      group: "Twofer on Atlantic" as const,
      claim: `${name} has code`,
      recorded: "deployed",
      live: `${n(bytes(codes[i]))} bytes`,
      ok: bytes(codes[i]) > 0,
    })),
    {
      id: "delegations",
      group: "Twofer on Atlantic",
      claim: "Accounts A and B are delegated to TwoferExecutor",
      recorded: "0xef0100 + executor",
      live: [codeA, codeB].map((c) => (c.toLowerCase() === designator ? "delegated" : c.slice(0, 10))).join(", "),
      ok: codeA.toLowerCase() === designator && codeB.toLowerCase() === designator,
    },
    {
      id: "p53",
      group: "Twofer on Atlantic",
      claim: "Approve + swap went through as one 0x53, sender paid no gas",
      recorded: `type 0x53, success, block ${n(pp.block)}`,
      live: r53 ? `type ${r53.type}, ${r53.status === "0x1" ? "success" : "failed"}, block ${n(hexToNum(r53.blockNumber))}` : "not found",
      ok: !!r53 && r53.type === "0x53" && r53.status === "0x1" && !!t53 && t53.from.toLowerCase() === pp.sender.toLowerCase(),
    },
    {
      id: "p53-balance",
      group: "Twofer on Atlantic",
      claim: "The sender’s PHRS did not move in that block",
      recorded: "0 wei change",
      live: `${(hexToBig(balAfter) - hexToBig(balBefore)).toString()} wei change`,
      ok: hexToBig(balAfter) === hexToBig(balBefore),
    },
    {
      id: "p53-allowance",
      group: "Twofer on Atlantic",
      claim: "No allowance to the swap is left open",
      recorded: "0",
      live: hexToBig(allowance).toString(),
      ok: hexToBig(allowance) === 0n,
    },
    {
      id: "self",
      group: "Twofer on Atlantic",
      claim: "The same batch, self-paid through the delegated account",
      recorded: `success, block ${n(sp.block)}`,
      live: rSelf ? `${rSelf.status === "0x1" ? "success" : "failed"}, block ${n(hexToNum(rSelf.blockNumber))}` : "not found",
      ok: !!rSelf && rSelf.status === "0x1",
    },
  ]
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
