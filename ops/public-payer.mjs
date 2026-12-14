// Send one approve + swap as a single 0x53 from a zero-PHRS-needed delegated account, paid by a PUBLIC
// Atlantic sponsor (not Twofer's policy). Shows the transaction shape works end to end on chain while
// TwoferSponsor's own vault is below the water level.
// Run: node public-payer.mjs [faucet|targeted|challenge]
import { writeFileSync, readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { encodeAbiParameters, encodeFunctionData, parseEther, formatEther } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { artifact, deployment, loadEnv, pub, ROOT, SEL, signSponsored, WILLPAY_CTX, EXPLORER } from "./lib.mjs"

const PAYERS = {
  faucet: "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356",
  targeted: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66",
  challenge: "0xfa219F1493D5ee63cEbC266327E40F0A299D431B",
}
const which = process.argv[2] ?? "faucet"
const payer = PAYERS[which]
const env = loadEnv()
const d = deployment()
const A = privateKeyToAccount(env.PRIVATE_KEY_B) // B: delegated to TwoferExecutor, untouched by other receipts
const exAbi = artifact("TwoferExecutor.sol", "TwoferExecutor").abi
const tokAbi = artifact("TwoferTestEnv.sol", "TwoferTestToken").abi
const SINGLE = "0x0100000000000000000000000000000000000000000000000000000000000000"
const CALLS = { type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }

const head = await pub.getBlock()
const amt = parseEther("7")
const calls = [
  { to: d.tokenIn, value: 0n, data: encodeFunctionData({ abi: tokAbi, functionName: "approve", args: [d.router, amt] }) },
  { to: d.router, value: 0n, data: SEL.swap + encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], [amt, amt, [d.tokenIn, d.tokenOut], A.address, head.timestamp + 3600n]).slice(2) },
]
const data = encodeFunctionData({ abi: exAbi, functionName: "execute", args: [SINGLE, encodeAbiParameters([CALLS], [calls])] })
const gasLimit = 250_000n
const baseFee = head.baseFeePerGas ?? 1_000_000_000n
const maxFeePerGas = baseFee * 2n
const nonce = await pub.getTransactionCount({ address: A.address })

// preview: willPay from the real sender, priced like the node will price it
const ctx = { chainId: 688689n, sender: A.address, nonce: BigInt(nonce), gasLimit, maxFeePerGas, effectivePriorityFeePerGas: 0n, calls: [{ to: A.address, value: 0n, data }], payerData: "0x" }
const preview = await pub.call({ account: A.address, to: payer, data: "0x1e0cf379" + encodeAbiParameters([WILLPAY_CTX], [ctx]).slice(2), gasPrice: baseFee, stateOverride: [{ address: A.address, balance: parseEther("1") }] }).then((r) => (BigInt(r.data ?? "0x0") === 1n ? "approve" : "decline")).catch((e) => "revert: " + (e.shortMessage ?? e.message).slice(0, 120))
console.log(`${which} sponsor preview for ${A.address}: ${preview}`)
if (preview !== "approve") process.exit(0)

const bal = async (t) => pub.readContract({ address: t, abi: tokAbi, functionName: "balanceOf", args: [A.address] })
const before = { phrs: await pub.getBalance({ address: A.address }), tin: await bal(d.tokenIn), tout: await bal(d.tokenOut) }
const signed = await signSponsored(A, { chainId: 688689n, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas, gasLimit, to: A.address, value: 0n, data, payer, payerData: "0x" })
const hash = await pub.request({ method: "eth_sendRawTransaction", params: [signed.raw] })
const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
const after = { phrs: await pub.getBalance({ address: A.address }), tin: await bal(d.tokenIn), tout: await bal(d.tokenOut) }
const allowance = await pub.readContract({ address: d.tokenIn, abi: tokAbi, functionName: "allowance", args: [A.address, d.router] })
const rec = {
  what: "approve + swap as ONE type-0x53 transaction from an EIP-7702 account delegated to TwoferExecutor, gas paid by a public Atlantic sponsor",
  payer, payerName: which, sender: A.address, tx: hash, type: r.type, status: r.status, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed),
  senderPhrsChange: formatEther(after.phrs - before.phrs), twinSpent: formatEther(before.tin - after.tin), twoutReceived: formatEther(after.tout - before.tout), allowanceAfter: allowance.toString(),
  explorer: `${EXPLORER}/tx/${hash}`,
}
console.log(JSON.stringify(rec, null, 2))
const p = join(ROOT, "docs/receipts/atlantic.json")
const out = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}
out.publicPayerBatch = rec
writeFileSync(p, JSON.stringify(out, null, 2) + "\n")
