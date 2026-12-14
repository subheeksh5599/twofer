// Gas that willPay itself costs on Atlantic, read with eth_estimateGas from the real sender (no
// transaction). This is what the sponsor's check takes out of each 0x53's gas limit.
// Run: npm run gas   -> writes docs/receipts/gas.json
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { encodeAbiParameters, encodeFunctionData, parseEther } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { artifact, deployment, loadEnv, pub, ROOT, RECIPE_ID, SEL, WILLPAY_CTX, PERMIT2 } from "./lib.mjs"

const env = loadEnv()
const d = deployment()
const A = privateKeyToAccount(env.PRIVATE_KEY_A)
const C = privateKeyToAccount(env.PRIVATE_KEY_C)
const exAbi = artifact("TwoferExecutor.sol", "TwoferExecutor").abi
const tokAbi = artifact("TwoferTestEnv.sol", "TwoferTestToken").abi
const SINGLE = "0x0100000000000000000000000000000000000000000000000000000000000000"
const CALLS = { type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }
const head = await pub.getBlock()
const amt = parseEther("1")
const approve = (spender) => ({ to: d.tokenIn, value: 0n, data: encodeFunctionData({ abi: tokAbi, functionName: "approve", args: [spender, amt] }) })
const swap = (to) => ({ to: d.router, value: 0n, data: SEL.swap + encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], [amt, amt, [d.tokenIn, d.tokenOut], to, head.timestamp + 3600n]).slice(2) })
const deposit = (to) => ({ to: d.vault, value: 0n, data: SEL.deposit + encodeAbiParameters([{ type: "uint256" }, { type: "address" }], [amt, to]).slice(2) })
const execute = (calls) => encodeFunctionData({ abi: exAbi, functionName: "execute", args: [SINGLE, encodeAbiParameters([CALLS], [calls])] })
const ctx = (sender, call, recipe) => ({ chainId: 688689n, sender, nonce: 0n, gasLimit: 300_000n, maxFeePerGas: 1_000_000_000n, effectivePriorityFeePerGas: 0n, calls: [call], payerData: recipe })

const cases = [
  ["plain account, 1 call: approve Permit2 (approved)", C.address, { to: d.tokenIn, value: 0n, data: approve(PERMIT2).data }, RECIPE_ID.permit2],
  ["delegated, 2 calls: approve + swap (approved)", A.address, { to: A.address, value: 0n, data: execute([approve(d.router), swap(A.address)]) }, RECIPE_ID.swap],
  ["delegated, 2 calls: approve + deposit (approved)", A.address, { to: A.address, value: 0n, data: execute([approve(d.vault), deposit(A.address)]) }, RECIPE_ID.deposit],
  ["delegated, 3 calls: refused at step 2", A.address, { to: A.address, value: 0n, data: execute([approve(d.router), swap(A.address), approve(C.address)]) }, RECIPE_ID.swap],
  ["delegated, 4 calls: refused at step 2", A.address, { to: A.address, value: 0n, data: execute([approve(d.router), swap(A.address), approve(C.address), approve(C.address)]) }, RECIPE_ID.swap],
]

const block = Number(await pub.getBlockNumber())
const rows = []
for (const [label, sender, call, recipe] of cases) {
  const data = "0x1e0cf379" + encodeAbiParameters([WILLPAY_CTX], [ctx(sender, call, recipe)]).slice(2)
  const ret = await pub.call({ account: sender, to: d.sponsor, data })
  const gas = await pub.estimateGas({ account: sender, to: d.sponsor, data })
  // estimateGas includes the 21,000 intrinsic cost and calldata of a top-level call; the node calls
  // willPay as an internal frame, so the frame's own cost is roughly the estimate minus intrinsic and calldata.
  const calldataGas = [...Buffer.from(data.slice(2), "hex")].reduce((s, b) => s + (b === 0 ? 4 : 16), 0)
  const row = { label, sender, willPay: BigInt(ret.data) === 1n, estimateGas: Number(gas), calldataBytes: (data.length - 2) / 2, frameGasApprox: Number(gas) - 21000 - calldataGas }
  rows.push(row)
  console.log(`${label.padEnd(52)} willPay=${row.willPay}  estimate ${row.estimateGas}  frame ~${row.frameGasApprox}`)
}
writeFileSync(join(ROOT, "docs/receipts/gas.json"), JSON.stringify({ network: "Pharos Atlantic (688689)", block, readAt: new Date().toISOString(), sponsor: d.sponsor, rows }, null, 2) + "\n")
console.log("wrote docs/receipts/gas.json")
