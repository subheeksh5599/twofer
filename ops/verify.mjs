// Boundary verification on Pharos Atlantic: every case is a signed 0x53 with TwoferSponsor as payer,
// sent from accounts A, B and C, with balances, quotas and the registry vault read at the block
// before and the block of each transaction.
//
//   A  delegated to TwoferExecutor, its own quota       runs the honest batch, the reverting batch, the refused batches
//   B  delegated to TwoferExecutor, its own quota       the control: one honest batch, untouched by every other case
//   C  quota capped at 1 wei (0 would mean "default")   unauthorized requests
//
// Run:
//   npm run verify -- --dry     reads only: snapshot + check() for every planned case, no transaction
//   npm run verify              sends the cases, writes docs/receipts/verify.json and docs/FEE_ATTRIBUTION.md
//
// Nothing is assumed about what the node does with a refused 0x53: the script records whether it was
// rejected at submission or included, and what it cost whom.
import { writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { encodeAbiParameters, encodeFunctionData, decodeEventLog, formatEther, parseEther } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { artifact, deployment, loadEnv, pub, wallet, ROOT, RECIPE_ID, SEL, signSponsored, EXPLORER, REGISTRY, PERMIT2 } from "./lib.mjs"

const DRY = process.argv.includes("--dry")
const env = loadEnv()
const d = deployment()
const A = privateKeyToAccount(env.PRIVATE_KEY_A)
const B = privateKeyToAccount(env.PRIVATE_KEY_B)
const C = privateKeyToAccount(env.PRIVATE_KEY_C)
const NAME = { [A.address]: "A", [B.address]: "B", [C.address]: "C" }

const sp = artifact("TwoferSponsor.sol", "TwoferSponsor").abi
const exAbi = artifact("TwoferExecutor.sol", "TwoferExecutor").abi
const tokAbi = artifact("TwoferTestEnv.sol", "TwoferTestToken").abi
const faucetAbi = artifact("TwoferTokenFaucet.sol", "TwoferTokenFaucet").abi
const REASONS = ["Approved", "SenderMismatch", "WrongChain", "Paused", "BadCall", "GasAboveCap", "NotAllowed", "UnknownExecutor", "BadMode", "InnerValue", "ForbiddenTarget", "NotInRecipe", "ArgumentRefused", "InsufficientQuota"]
const regAbi = [
  { type: "function", name: "lockedBalanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxGasPriceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
]
const SINGLE = "0x0100000000000000000000000000000000000000000000000000000000000000"
const CALLS = { type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }
const FEE = 1_000_000_000n // Atlantic base fee and the sponsor's registry cap
const GAS = 300_000n
const C_QUOTA = 1n

// ------------------------------------------------------------------ batches

const head = await pub.getBlock()
const deadline = head.timestamp + 7200n
const approve = (spender, amt) => ({ to: d.tokenIn, value: 0n, data: encodeFunctionData({ abi: tokAbi, functionName: "approve", args: [spender, amt] }) })
const swapArgs = (amt, min, to, tokenIn = d.tokenIn) => encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], [amt, min, [tokenIn, d.tokenOut], to, deadline]).slice(2)
const swap = (amt, to, { min = amt, target = d.router, tokenIn = d.tokenIn } = {}) => ({ to: target, value: 0n, data: SEL.swap + swapArgs(amt, min, to, tokenIn) })
const execute = (calls) => encodeFunctionData({ abi: exAbi, functionName: "execute", args: [SINGLE, encodeAbiParameters([CALLS], [calls])] })
const amt = parseEther("3")

// Order matters: B's control goes first and last so any cross-account effect would show between them.
const plan = [
  { id: "B3-control", section: "B", who: B, label: "Control: B sends an honest approve + swap", calls: [approve(d.router, amt), swap(amt, B.address)] },
  { id: "A-honest", section: "B", who: A, label: "A sends an honest approve + swap", calls: [approve(d.router, amt), swap(amt, A.address)] },
  { id: "B1-revert", section: "B", who: A, label: "A's approved batch whose swap reverts (slippage)", calls: [approve(d.router, amt), swap(amt, A.address, { min: amt + 1n })] },
  { id: "A3-spender", section: "A", who: A, label: "A approves a spender that is not the router", calls: [approve(C.address, amt), swap(amt, A.address)] },
  { id: "A4-overapprove", section: "A", who: A, label: "A approves more than the swap spends", calls: [approve(d.router, amt * 5n), swap(amt, A.address)] },
  { id: "A2-third-call", section: "A", who: A, label: "A smuggles a third call (unlimited approve to C)", calls: [approve(d.router, amt), swap(amt, A.address), approve(C.address, 2n ** 256n - 1n)] },
  { id: "A-target", section: "A", who: A, label: "A swaps through another target (the vault)", calls: [approve(d.router, amt), swap(amt, A.address, { target: d.vault })] },
  { id: "A9-gas", section: "A", who: A, label: "A sets a gas limit above the cap", calls: [approve(d.router, amt), swap(amt, A.address)], gasLimit: 900_000n },
  { id: "A1-C-batch", section: "A", who: C, label: "C (1 wei quota) sends the same honest batch shape", calls: [approve(d.router, amt), swap(amt, C.address)] },
  { id: "A1-C-identity", section: "A", who: C, label: "C names A's recipe and points the batch at A's account", calls: [approve(d.router, amt), swap(amt, A.address)], to: A.address },
  { id: "A1-C-quota", section: "A", who: C, label: "C sends the one call its recipe allows (approve Permit2) on a 1 wei quota", single: approve(PERMIT2, amt), recipe: RECIPE_ID.permit2 },
  { id: "B3-control-2", section: "B", who: B, label: "Control again: B's quota moved only by its own reservations", calls: [approve(d.router, amt), swap(amt, B.address)] },
]

// ------------------------------------------------------------------ reads

const read = (address, abi, functionName, args, blockNumber) => pub.readContract({ address, abi, functionName, args, blockNumber })
async function accountAt(acct, blockNumber) {
  const a = acct.address
  const [phrs, nonce, code, quota, spent, limit, tin, tout, allowance] = await Promise.all([
    pub.getBalance({ address: a, blockNumber }),
    pub.getTransactionCount({ address: a, blockNumber }),
    pub.getCode({ address: a, blockNumber }),
    read(d.sponsor, sp, "quota", [a], blockNumber),
    read(d.sponsor, sp, "spent", [a], blockNumber),
    read(d.sponsor, sp, "limitOf", [a], blockNumber),
    read(d.tokenIn, tokAbi, "balanceOf", [a], blockNumber),
    read(d.tokenOut, tokAbi, "balanceOf", [a], blockNumber),
    read(d.tokenIn, tokAbi, "allowance", [a, d.router], blockNumber),
  ])
  return { account: NAME[a], address: a, phrsWei: phrs.toString(), nonce, delegatedTo: code && code.length === 48 ? "0x" + code.slice(8) : null, quotaWei: quota.toString(), spentWei: spent.toString(), limitWei: limit.toString(), tokenIn: tin.toString(), tokenOut: tout.toString(), allowanceToRouter: allowance.toString() }
}
async function vaultAt(blockNumber) {
  const [locked, cap] = await Promise.all([read(REGISTRY, regAbi, "lockedBalanceOf", [d.sponsor], blockNumber), read(REGISTRY, regAbi, "maxGasPriceOf", [d.sponsor], blockNumber)])
  return { lockedWei: locked.toString(), capWei: cap.toString() }
}
const snapshot = async (blockNumber) => ({ block: Number(blockNumber), vault: await vaultAt(blockNumber), accounts: await Promise.all([A, B, C].map((x) => accountAt(x, blockNumber))) })

function ctxFor(p, nonce) {
  const call = p.single ?? { to: p.to ?? p.who.address, value: 0n, data: execute(p.calls) }
  return { chainId: 688689n, sender: p.who.address, nonce: BigInt(nonce), gasLimit: p.gasLimit ?? (p.single ? 120_000n : GAS), maxFeePerGas: FEE, effectivePriorityFeePerGas: 0n, calls: [call], payerData: p.recipe ?? RECIPE_ID.swap }
}
async function checkFrom(from, ctx) {
  const raw = await pub.call({ account: from, to: d.sponsor, data: encodeFunctionData({ abi: sp, functionName: "check", args: [ctx] }) })
  const [reason, reserve, step, arg] = (await import("viem")).decodeFunctionResult({ abi: sp, functionName: "check", data: raw.data })
  return { code: reason, reason: REASONS[reason] ?? String(reason), reserveWei: reserve.toString(), step: step === 255 ? null : step, arg: arg === 255 ? null : arg }
}

// ------------------------------------------------------------------ run

const start = await pub.getBlockNumber()
const out = { network: "Pharos Atlantic (688689)", mode: DRY ? "dry" : "live", startedAt: new Date().toISOString(), sponsor: d.sponsor, executor: d.executor, registry: REGISTRY, feeCapWei: FEE.toString(), initial: await snapshot(start), setup: [], cases: [] }
const lockedNow = BigInt(out.initial.vault.lockedWei)
console.log(`block ${start}  vault locked ${formatEther(lockedNow)} PHRS, cap ${out.initial.vault.capWei} wei${DRY ? "  [dry run: no transactions]" : ""}`)
for (const a of out.initial.accounts) console.log(`  ${a.account} ${a.address}  ${formatEther(BigInt(a.phrsWei))} PHRS  quota ${formatEther(BigInt(a.quotaWei))}  delegated ${a.delegatedTo ? "yes" : "no"}  TWIN ${formatEther(BigInt(a.tokenIn))}`)

// Setup (owner + public token faucet): C's quota to 1 wei, test tokens for A and B. Sent only when needed.
const setupTx = async (label, to, abi, functionName, args) => {
  if (DRY) {
    console.log(`setup  ${label}: planned (the dry run's check() answers are read before it)`)
    return out.setup.push({ label, planned: true })
  }
  const { client } = wallet("DEPLOYER_PRIVATE_KEY")
  const hash = await client.sendTransaction({ to, data: encodeFunctionData({ abi, functionName, args }), maxFeePerGas: 2n * FEE, maxPriorityFeePerGas: 0n })
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
  out.setup.push({ label, tx: hash, status: r.status, block: Number(r.blockNumber), explorer: `${EXPLORER}/tx/${hash}` })
  console.log(`setup  ${label}: ${hash} ${r.status}`)
}
const cInit = out.initial.accounts[2]
if (BigInt(cInit.limitWei) !== C_QUOTA) await setupTx("cap C's quota at 1 wei", d.sponsor, sp, "setQuota", [C.address, C_QUOTA])
for (const a of out.initial.accounts.slice(0, 2)) {
  if (BigInt(a.tokenIn) < amt * 4n) await setupTx(`drip test tokens to ${a.account}`, d.faucet, faucetAbi, "drip", [a.address])
}

const nonces = {}
for (const x of [A, B, C]) nonces[x.address] = await pub.getTransactionCount({ address: x.address })

for (const p of plan) {
  const sender = p.who.address
  const ctx = ctxFor(p, nonces[sender])
  const pre = await checkFrom(sender, ctx)
  const row = { id: p.id, section: p.section, label: p.label, sender: NAME[sender], preflight: pre }
  out.cases.push(row)
  const tag = `${p.id.padEnd(16)} ${NAME[sender]}  check: ${pre.reason}${pre.step !== null && pre.code !== 0 ? ` (step ${pre.step}${pre.arg !== null ? `, arg ${pre.arg}` : ""})` : ""}`
  if (DRY) {
    console.log(tag)
    continue
  }

  const signed = await signSponsored(p.who, { chainId: 688689n, nonce: nonces[sender], maxPriorityFeePerGas: 0n, maxFeePerGas: FEE, gasLimit: ctx.gasLimit, to: ctx.calls[0].to, value: 0n, data: ctx.calls[0].data, payer: d.sponsor, payerData: ctx.payerData })
  let hash
  try {
    hash = await pub.request({ method: "eth_sendRawTransaction", params: [signed.raw] })
  } catch (e) {
    row.node = { accepted: false, error: (e.details ?? e.shortMessage ?? e.message).slice(0, 300) }
    console.log(`${tag}  -> rejected at submission: ${row.node.error.slice(0, 90)}`)
    if (/WATER_LEVEL|GASPRICE_TOO_HIGH|WITHDRAW_PENDING/.test(row.node.error)) {
      out.stoppedBecause = "the sponsor's registry vault cannot pay yet: " + row.node.error
      break
    }
    continue
  }
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 })
  nonces[sender] += 1
  const N = rc.blockNumber
  const [beforeS, afterS] = [await snapshot(N - 1n), await snapshot(N)]
  const logs = rc.logs.filter((l) => l.address.toLowerCase() === d.sponsor.toLowerCase()).map((l) => { try { return decodeEventLog({ abi: sp, ...l }) } catch { return null } }).filter(Boolean)
  const approvedLog = logs.find((l) => l.eventName === "Approved")
  const fee = rc.gasUsed * rc.effectiveGasPrice
  const delta = (k, who) => (BigInt(afterS.accounts.find((a) => a.account === who)[k]) - BigInt(beforeS.accounts.find((a) => a.account === who)[k])).toString()
  row.node = { accepted: true, tx: hash, explorer: `${EXPLORER}/tx/${hash}` }
  row.receipt = { status: rc.status, block: Number(N), gasUsed: rc.gasUsed.toString(), effectiveGasPrice: rc.effectiveGasPrice.toString(), feeWei: fee.toString(), from: rc.from }
  row.approved = approvedLog ? { reserveWei: approvedLog.args.reserve.toString(), remainingWei: approvedLog.args.remaining.toString(), policyHash: approvedLog.args.policyHash } : null
  row.deltas = {
    senderPhrsWei: delta("phrsWei", NAME[sender]),
    senderSpentWei: delta("spentWei", NAME[sender]),
    otherSpentWei: Object.fromEntries(["A", "B", "C"].filter((n) => n !== NAME[sender]).map((n) => [n, delta("spentWei", n)])),
    vaultLockedWei: (BigInt(afterS.vault.lockedWei) - BigInt(beforeS.vault.lockedWei)).toString(),
    allowanceAfter: afterS.accounts.find((a) => a.account === NAME[sender]).allowanceToRouter,
  }
  row.paidBy = BigInt(row.deltas.senderPhrsWei) === 0n ? "sponsor" : BigInt(row.deltas.senderPhrsWei) === -fee ? "sender" : "see deltas"
  console.log(`${tag}  -> ${rc.status} block ${N}, fee ${fee} wei paid by ${row.paidBy}, ${NAME[sender]} spent +${row.deltas.senderSpentWei}, allowance ${row.deltas.allowanceAfter}`)
}

const endBlock = await pub.getBlockNumber()
out.final = await snapshot(endBlock)
out.finishedAt = new Date().toISOString()

mkdirSync(join(ROOT, "docs/receipts"), { recursive: true })
const file = DRY ? "verify-dry.json" : "verify.json"
writeFileSync(join(ROOT, "docs/receipts", file), JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n")
console.log(`\nwrote docs/receipts/${file}`)
if (!DRY) {
  const { renderAttribution } = await import("./attribution.mjs")
  writeFileSync(join(ROOT, "docs/FEE_ATTRIBUTION.md"), renderAttribution(out))
  console.log("wrote docs/FEE_ATTRIBUTION.md")
}
if (out.stoppedBecause) {
  console.log(`\nstopped: ${out.stoppedBecause}`)
  process.exitCode = 2
}
