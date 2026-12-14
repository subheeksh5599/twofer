import record from "../../../contracts/deployments/atlantic.json"
import { getAddress, type Address } from "viem"

/** Addresses from contracts/deployments/atlantic.json, written by ops/deploy.mjs. */
const a = (x: string) => getAddress(x) as Address

export const DEPLOYMENT = {
  owner: a(record.owner),
  registry: a(record.registry),
  executor: a(record.executor),
  executorCodehash: record.executorCodehash as `0x${string}`,
  sponsor: a(record.sponsor),
  tokenIn: a(record.tokenIn),
  tokenOut: a(record.tokenOut),
  router: a(record.router),
  vault: a(record.vault),
  faucet: a(record.faucet),
  defaultQuotaWei: BigInt(record.defaultQuotaWei),
  senderA: a(record.senderA),
  senderB: a(record.senderB),
  maxGasPerTx: BigInt(record.maxGasPerTx),
  quotaWei: BigInt(record.quotaWei),
  deployedAt: record.deployedAt,
  txs: record.txs as { label: string; hash: `0x${string}`; block: number; gasUsed: number }[],
  previousSponsors: (record.previousSponsors ?? []).map(a),
}
