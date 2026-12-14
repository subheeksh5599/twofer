// Deploy Twofer to Pharos Atlantic and configure it. Writes contracts/deployments/atlantic.json.
// Run: npm run deploy  (needs DEPLOYER_PRIVATE_KEY and PRIVATE_KEY_A / PRIVATE_KEY_B in ../.env)
import { writeFileSync, mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { encodeFunctionData, parseEther, getAddress } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { artifact, deployment, DEPLOYMENT, EXPLORER, loadEnv, pub, recipes, REGISTRY, PERMIT2, wallet } from "./lib.mjs"

const env = loadEnv()
const { account, client } = wallet("DEPLOYER_PRIVATE_KEY")
const A = privateKeyToAccount(env.PRIVATE_KEY_A).address
const B = privateKeyToAccount(env.PRIVATE_KEY_B).address
const QUOTA = parseEther(process.env.QUOTA ?? "0.005")
// any sender may reserve this much in total without being listed: 10 batches of 300,000 gas at 1 gwei
const DEFAULT_QUOTA = parseEther(process.env.DEFAULT_QUOTA ?? "0.003")
const MAX_GAS = BigInt(process.env.MAX_GAS_PER_TX ?? "500000")

const fees = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n }
const txs = []

async function wait(label, hash) {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`)
  txs.push({ label, hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed) })
  console.log(`${label.padEnd(28)} ${hash} block ${r.blockNumber} gas ${r.gasUsed}`)
  return r
}

async function deploy(label, file, name, args = []) {
  const { abi, bytecode } = artifact(file, name)
  const hash = await client.deployContract({ abi, bytecode, args, ...fees })
  const r = await wait(`deploy ${label}`, hash)
  return getAddress(r.contractAddress)
}

async function send(label, to, abi, functionName, args) {
  const hash = await client.sendTransaction({ to, data: encodeFunctionData({ abi, functionName, args }), ...fees })
  return wait(label, hash)
}

console.log(`deployer ${account.address}, balance ${(await pub.getBalance({ address: account.address })) / 10n ** 15n} mPHRS`)

// SPONSOR_ONLY=1 keeps the executor (accounts stay delegated) and the test tokens, and replaces the sponsor
const prev = process.env.SPONSOR_ONLY ? deployment() : null
const token = artifact("TwoferTestEnv.sol", "TwoferTestToken").abi
const sp = artifact("TwoferSponsor.sol", "TwoferSponsor").abi
let executor, tokenIn, tokenOut, router, vault
if (prev) {
  ;({ executor, tokenIn, tokenOut, router, vault } = prev)
  txs.push(...prev.txs.filter((t) => !/pin executor|set recipe|quota|TwoferSponsor/.test(t.label)))
}
if (!prev) executor = await deploy("TwoferExecutor", "TwoferExecutor.sol", "TwoferExecutor")
const sponsor = await deploy("TwoferSponsor", "TwoferSponsor.sol", "TwoferSponsor", [account.address, REGISTRY, MAX_GAS])
if (!prev) {
  tokenIn = await deploy("TWIN", "TwoferTestEnv.sol", "TwoferTestToken", ["Twofer Test In", "TWIN", parseEther("1000000")])
  tokenOut = await deploy("TWOUT", "TwoferTestEnv.sol", "TwoferTestToken", ["Twofer Test Out", "TWOUT", parseEther("1000000")])
  router = await deploy("TwoferTestSwap", "TwoferTestEnv.sol", "TwoferTestSwap")
  vault = await deploy("TwoferTestVault", "TwoferTestEnv.sol", "TwoferTestVault", [tokenIn])
  await send("fund router with TWOUT", tokenOut, token, "transfer", [router, parseEther("500000")])
  await send("send A 1,000 TWIN", tokenIn, token, "transfer", [A, parseEther("1000")])
  await send("send B 1,000 TWIN", tokenIn, token, "transfer", [B, parseEther("1000")])
}
// token faucet so anyone can try a recipe; kept across sponsor-only redeploys
let faucet = prev?.faucet
if (!faucet) {
  faucet = await deploy("TwoferTokenFaucet", "TwoferTokenFaucet.sol", "TwoferTokenFaucet", [tokenIn, parseEther("100")])
  await send("fund faucet with TWIN", tokenIn, token, "transfer", [faucet, parseEther("400000")])
}
await send("pin executor", sponsor, sp, "pinExecutor", [executor, true])
for (const r of recipes({ tokenIn, router, vault })) {
  await send(`set recipe ${Buffer.from(r.id.slice(2), "hex").toString().replace(/\0+$/, "")}`, sponsor, sp, "setRecipe", [r.id, r.batch, r.steps, r.conds])
}
await send("default quota", sponsor, sp, "setDefaultQuota", [DEFAULT_QUOTA])
await send("quota for A", sponsor, sp, "setQuota", [A, QUOTA])
await send("quota for B", sponsor, sp, "setQuota", [B, QUOTA])

const { keccak256 } = await import("viem")
const executorCodehash = keccak256(await pub.getCode({ address: executor }))
const out = {
  chainId: 688689,
  explorer: EXPLORER,
  deployedAt: new Date().toISOString(),
  owner: account.address,
  registry: REGISTRY,
  permit2: PERMIT2,
  executor,
  executorCodehash,
  sponsor,
  tokenIn,
  tokenOut,
  router,
  vault,
  senderA: A,
  senderB: B,
  quotaWei: QUOTA.toString(),
  defaultQuotaWei: DEFAULT_QUOTA.toString(),
  faucet,
  previousSponsors: prev ? [...(prev.previousSponsors ?? []), prev.sponsor] : [],
  maxGasPerTx: MAX_GAS.toString(),
  txs,
}
mkdirSync(dirname(DEPLOYMENT), { recursive: true })
writeFileSync(DEPLOYMENT, JSON.stringify(out, null, 2) + "\n")
console.log(`wrote ${DEPLOYMENT}`)
void deployment
