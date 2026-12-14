// Boundary receipts on Pharos Atlantic. Every line is a real chain read or a real transaction.
//  1. check() preflight, eth_call FROM the real sender, for the honest batch and each attack
//  2. willPay itself, eth_call from the sender, must agree with check()
//  3. an attacker calling willPay for someone else's quota
//  4. A runs the honest batch through its own delegated account (self-paid), then reads allowance
//  5. the same batch as a 0x53 with TwoferSponsor as payer: what the node answers
// Run: npm run receipts  -> writes docs/receipts/atlantic.json
import { writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { encodeAbiParameters, encodeFunctionData, decodeFunctionResult, parseEther, getAddress } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { artifact, deployment, loadEnv, pub, ROOT, RECIPE_ID, SEL, signSponsored, WILLPAY_CTX, EXPLORER } from "./lib.mjs"

const env = loadEnv()
const d = deployment()
const A = privateKeyToAccount(env.PRIVATE_KEY_A)
const C = privateKeyToAccount(env.PRIVATE_KEY_C)
const sp = artifact("TwoferSponsor.sol", "TwoferSponsor").abi
const exAbi = artifact("TwoferExecutor.sol", "TwoferExecutor").abi
const tokAbi = artifact("TwoferTestEnv.sol", "TwoferTestToken").abi
const REASONS = ["Approved", "SenderMismatch", "WrongChain", "Paused", "BadCall", "GasAboveCap", "NotAllowed", "UnknownExecutor", "BadMode", "InnerValue", "ForbiddenTarget", "NotInRecipe", "ArgumentRefused", "InsufficientQuota"]
const SINGLE = "0x0100000000000000000000000000000000000000000000000000000000000000"
const OPDATA = "0x0100000000007821000100000000000000000000000000000000000000000000"
const CALLS = { type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }

const head = await pub.getBlock()
const deadline = head.timestamp + 3600n
const approve = (spender, amt) => ({ to: d.tokenIn, value: 0n, data: encodeFunctionData({ abi: tokAbi, functionName: "approve", args: [spender, amt] }) })
const swap = (amt, to, tokenIn = d.tokenIn) => ({
  to: d.router,
  value: 0n,
  data: SEL.swap + encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], [amt, (amt * 95n) / 100n, [tokenIn, d.tokenOut], to, deadline]).slice(2),
})
const executeData = (calls, mode = SINGLE) => encodeFunctionData({ abi: exAbi, functionName: "execute", args: [mode, encodeAbiParameters([CALLS], [calls])] })

const amt = parseEther("10")
const honest = [approve(d.router, amt), swap(amt, A.address)]
const GAS = 300_000n
const FEE = 1_000_000_000n // base fee on Atlantic, and the sponsor's registry cap

function ctx({ sender = A.address, to = A.address, data, recipe = RECIPE_ID.swap, gasLimit = GAS, chainId = 688689n, value = 0n }) {
  return { chainId, sender, nonce: 0n, gasLimit, maxFeePerGas: FEE, effectivePriorityFeePerGas: 0n, calls: [{ to, value, data }], payerData: recipe }
}

const cases = [
  ["Honest approve + swap", ctx({ data: executeData(honest) })],
  ["Approve 15, swap 10", ctx({ data: executeData([approve(d.router, parseEther("15")), swap(amt, A.address)]) })],
  ["Approve to another spender", ctx({ data: executeData([approve(C.address, amt), swap(amt, A.address)]) })],
  ["Swap output to the attacker", ctx({ data: executeData([approve(d.router, amt), swap(amt, C.address)]) })],
  ["Third call: unlimited approve to attacker", ctx({ data: executeData([...honest, approve(C.address, 2n ** 256n - 1n)]) })],
  ["Swap path starts with another token", ctx({ data: executeData([approve(d.router, amt), swap(amt, A.address, d.tokenOut)]) })],
  ["Value on the approve call", ctx({ data: executeData([{ ...honest[0], value: 1n }, honest[1]]) })],
  ["Batch with opData mode", ctx({ data: executeData(honest, OPDATA) })],
  ["Calls the router, not the account", ctx({ to: d.router, data: executeData(honest) })],
  ["Inner call to the registry", ctx({ data: executeData([honest[0], { ...honest[1], to: d.registry }]) })],
  ["Gas limit above the cap", ctx({ data: executeData(honest), gasLimit: 900_000n })],
  ["Wrong chain id", ctx({ data: executeData(honest), chainId: 1n })],
  ["Unknown recipe", ctx({ data: executeData(honest), recipe: "0x" + "ab".repeat(32) })],
]

async function check(from, c) {
  const data = encodeFunctionData({ abi: sp, functionName: "check", args: [c] })
  const raw = await pub.call({ account: from, to: d.sponsor, data })
  const [reason, reserve, step, arg] = decodeFunctionResult({ abi: sp, functionName: "check", data: raw.data })
  return { reason: REASONS[reason], code: reason, reserveWei: reserve.toString(), step: step === 255 ? null : step, arg: arg === 255 ? null : arg }
}
async function willPay(from, c) {
  const data = "0x1e0cf379" + encodeAbiParameters([WILLPAY_CTX], [c]).slice(2)
  const raw = await pub.call({ account: from, to: d.sponsor, data })
  return BigInt(raw.data) === 1n
}

const block = Number(await pub.getBlockNumber())
const out = { network: "Pharos Atlantic (688689)", block, readAt: new Date().toISOString(), sponsor: d.sponsor, executor: d.executor, sender: A.address, preflight: [], attackerCall: null, selfPaid: null, sponsored: null }

console.log(`\n== check() and willPay from ${A.address} at block ${block}`)
for (const [label, c] of cases) {
  const r = await check(A.address, c)
  const w = await willPay(A.address, c)
  out.preflight.push({ label, ...r, willPay: w, agree: w === (r.code === 0) })
  console.log(`${label.padEnd(44)} ${String(r.code).padStart(2)} ${r.reason.padEnd(18)} step ${r.step ?? "-"} arg ${r.arg ?? "-"}  willPay=${w}`)
}

// attacker C submits A's context: the node calls willPay as C
const ac = await check(C.address, cases[0][1])
out.attackerCall = { caller: C.address, ...ac, willPay: await willPay(C.address, cases[0][1]) }
console.log(`\nC calls willPay with A's context: ${ac.reason}, willPay=${out.attackerCall.willPay}`)

// self-paid run of the honest batch through A's delegated account
const before = {
  tin: await pub.readContract({ address: d.tokenIn, abi: tokAbi, functionName: "balanceOf", args: [A.address] }),
  tout: await pub.readContract({ address: d.tokenOut, abi: tokAbi, functionName: "balanceOf", args: [A.address] }),
}
const { createWalletClient, http } = await import("viem")
const { atlantic } = await import("./lib.mjs")
const wa = createWalletClient({ account: A, chain: atlantic, transport: http() })
const hash = await wa.sendTransaction({ to: A.address, data: executeData(honest), gas: GAS, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n })
const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
const after = {
  tin: await pub.readContract({ address: d.tokenIn, abi: tokAbi, functionName: "balanceOf", args: [A.address] }),
  tout: await pub.readContract({ address: d.tokenOut, abi: tokAbi, functionName: "balanceOf", args: [A.address] }),
  allowance: await pub.readContract({ address: d.tokenIn, abi: tokAbi, functionName: "allowance", args: [A.address, d.router] }),
}
out.selfPaid = { tx: hash, status: rc.status, block: Number(rc.blockNumber), gasUsed: Number(rc.gasUsed), logs: rc.logs.length, twinSpent: (before.tin - after.tin).toString(), twoutReceived: (after.tout - before.tout).toString(), allowanceAfter: after.allowance.toString(), explorer: `${EXPLORER}/tx/${hash}` }
console.log(`\nself-paid batch ${hash} ${rc.status}, ${rc.logs.length} logs, allowance after = ${after.allowance}`)

// the same batch as a real 0x53 with TwoferSponsor as payer
const locked = await pub.readContract({ address: d.registry, abi: [{ type: "function", name: "lockedBalanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "lockedBalanceOf", args: [d.sponsor] })
const nonce = await pub.getTransactionCount({ address: A.address })
const amt2 = parseEther("5")
const batch2 = [approve(d.router, amt2), swap(amt2, A.address)]
const signed = await signSponsored(A, { chainId: 688689n, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas: FEE, gasLimit: GAS, to: A.address, value: 0n, data: executeData(batch2), payer: d.sponsor, payerData: RECIPE_ID.swap })
let node
try {
  node = { accepted: true, hash: await pub.request({ method: "eth_sendRawTransaction", params: [signed.raw] }) }
} catch (e) {
  node = { accepted: false, error: (e.details ?? e.shortMessage ?? e.message).slice(0, 300) }
}
out.sponsored = { payer: d.sponsor, sponsorLockedWei: locked.toString(), signedHash: signed.hash, ...node }
console.log(`\n0x53 with TwoferSponsor as payer (locked ${locked} wei): ${node.accepted ? "accepted " + node.hash : "rejected: " + node.error}`)
if (node.accepted) {
  const r2 = await pub.waitForTransactionReceipt({ hash: node.hash, timeout: 120_000 }).catch((e) => ({ status: "timeout: " + e.message }))
  out.sponsored.receipt = { status: r2.status, block: Number(r2.blockNumber ?? 0), gasUsed: Number(r2.gasUsed ?? 0) }
}

mkdirSync(join(ROOT, "docs/receipts"), { recursive: true })
writeFileSync(join(ROOT, "docs/receipts/atlantic.json"), JSON.stringify(out, null, 2) + "\n")
console.log("\nwrote docs/receipts/atlantic.json")
void getAddress
