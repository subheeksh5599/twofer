// Set the sponsor's registry gas-price cap and lock PHRS for it. Owner only.
// Run: npm run vault -- <capGwei> <lockPHRS>      e.g. npm run vault -- 1 1.9
import { encodeFunctionData, parseEther, parseGwei, formatEther } from "viem"
import { artifact, deployment, pub, wallet } from "./lib.mjs"

const [capGwei = "1", lockPhrs = "0"] = process.argv.slice(2)
const d = deployment()
const { client } = wallet("DEPLOYER_PRIVATE_KEY")
const sp = artifact("TwoferSponsor.sol", "TwoferSponsor").abi
const fees = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n }
const reg = [
  { type: "function", name: "lockedBalanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxGasPriceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
]

async function run(label, functionName, args = [], value = 0n) {
  const hash = await client.sendTransaction({ to: d.sponsor, data: encodeFunctionData({ abi: sp, functionName, args }), value, ...fees })
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
  console.log(`${label}: ${hash} ${r.status} block ${r.blockNumber}`)
  if (r.status !== "success") process.exit(1)
}

await run(`cap ${capGwei} gwei`, "setVaultMaxGasPrice", [parseGwei(capGwei)])
if (parseEther(lockPhrs) > 0n) await run(`lock ${lockPhrs} PHRS`, "fundVault", [], parseEther(lockPhrs))
const locked = await pub.readContract({ address: d.registry, abi: reg, functionName: "lockedBalanceOf", args: [d.sponsor] })
const cap = await pub.readContract({ address: d.registry, abi: reg, functionName: "maxGasPriceOf", args: [d.sponsor] })
console.log(`registry now: locked ${formatEther(locked)} PHRS, cap ${cap} wei`)
