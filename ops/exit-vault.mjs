// Full exit of the sponsor's registry vault: `node exit-vault.mjs request` now, `node exit-vault.mjs claim` after the delay.
import { encodeFunctionData, formatEther } from "viem"
import { artifact, pub, wallet } from "./lib.mjs"

const [step, sponsorArg] = process.argv.slice(2)
const sponsor = sponsorArg ?? (await import("./lib.mjs")).deployment().sponsor
const { client } = wallet("DEPLOYER_PRIVATE_KEY")
const sp = artifact("TwoferSponsor.sol", "TwoferSponsor").abi
const fn = step === "claim" ? "claimVaultExit" : "requestVaultExit"
const hash = await client.sendTransaction({ to: sponsor, data: encodeFunctionData({ abi: sp, functionName: fn }), maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n })
const r = await pub.waitForTransactionReceipt({ hash })
const reg = [{ type: "function", name: "withdrawalOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }, { type: "uint256" }] }]
const [amount, ready] = await pub.readContract({ address: "0x6971878d08a820dcd2ac83a879752788ade4f6c5", abi: reg, functionName: "withdrawalOf", args: [sponsor] })
console.log(`${fn} ${hash} ${r.status} block ${r.blockNumber}; pending ${formatEther(amount)} PHRS, ready at block ${ready}`)
