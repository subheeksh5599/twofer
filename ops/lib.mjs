// Shared helpers for Twofer ops on Pharos Atlantic. Keys come from ../.env and are never printed.
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  concat,
  toRlp,
  numberToHex,
  hexToBigInt,
  getAddress,
  pad,
  stringToHex,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(here, "..")
export const DEPLOYMENT = join(ROOT, "contracts/deployments/atlantic.json")

export function loadEnv() {
  const p = join(ROOT, ".env")
  const env = {}
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2]
  }
  return env
}

export const atlantic = defineChain({
  id: 688689,
  name: "Pharos Atlantic",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: ["https://atlantic.dplabs-internal.com"] } },
  blockExplorers: { default: { name: "Pharosscan", url: "https://atlantic.pharosscan.xyz" } },
})

export const REGISTRY = getAddress("0x6971878d08a820dcd2ac83a879752788ade4f6c5")
export const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
export const EXPLORER = "https://atlantic.pharosscan.xyz"

// A dedicated endpoint is recommended for verification runs (the public one allows 500 requests per
// 5 minutes). PHAROS_RPC_URL in the shell or in .env overrides the public RPC; .env is optional here so
// keyless commands such as reproduce work in a fresh clone.
export const RPC_URL = process.env.PHAROS_RPC_URL || (existsSync(join(ROOT, ".env")) && loadEnv().PHAROS_RPC_URL) || atlantic.rpcUrls.default.http[0]

export const pub = createPublicClient({ chain: atlantic, transport: http(RPC_URL, { retryCount: 5, retryDelay: 800 }) })

export function wallet(pkName) {
  const env = loadEnv()
  const pk = env[pkName]
  if (!pk) throw new Error(`${pkName} is missing from .env`)
  const account = privateKeyToAccount(pk)
  return { account, client: createWalletClient({ account, chain: atlantic, transport: http(RPC_URL) }) }
}

export function artifact(file, name) {
  const p = join(ROOT, "contracts/out", file, `${name}.json`)
  const j = JSON.parse(readFileSync(p, "utf8"))
  return { abi: j.abi, bytecode: j.bytecode.object }
}

export function deployment() {
  if (!existsSync(DEPLOYMENT)) throw new Error("No deployment yet: run npm run deploy")
  return JSON.parse(readFileSync(DEPLOYMENT, "utf8"))
}

// ------------------------------------------------------------------ recipe words (mirror of RecipeWords.sol)

export const KIND = { SENDER: 1, CONSTANT: 2, TARGET_OF_STEP: 3, EQUALS_ARG: 4, PATH_STARTS_WITH: 5, MAX: 6 }
export const RECIPE_ID = {
  swap: stringToHex("approve-swap-v1", { size: 32 }),
  deposit: stringToHex("approve-deposit-v1", { size: 32 }),
  permit2: stringToHex("approve-permit2-v1", { size: 32 }),
}
export const SEL = { approve: "0x095ea7b3", swap: "0x38ed1739", deposit: "0x6e553f65", execute: "0xe9ae5c53" }

const step = (target, sel) => BigInt(target) | (BigInt(sel) << 160n)
const cond = (kind, arg, refStep = 0, refArg = 0, value = 0n) =>
  BigInt(kind) | (BigInt(arg) << 8n) | (BigInt(refStep) << 16n) | (BigInt(refArg) << 24n) | (BigInt(value) << 96n)

export function recipes({ tokenIn, router, vault }) {
  return [
    {
      id: RECIPE_ID.swap,
      batch: true,
      steps: [step(tokenIn, SEL.approve), step(router, SEL.swap)],
      conds: [
        [cond(KIND.TARGET_OF_STEP, 0, 1), cond(KIND.EQUALS_ARG, 1, 1, 0)],
        [cond(KIND.PATH_STARTS_WITH, 2, 0, 0, BigInt(tokenIn)), cond(KIND.SENDER, 3)],
      ],
    },
    {
      id: RECIPE_ID.deposit,
      batch: true,
      steps: [step(tokenIn, SEL.approve), step(vault, SEL.deposit)],
      conds: [[cond(KIND.TARGET_OF_STEP, 0, 1), cond(KIND.EQUALS_ARG, 1, 1, 0)], [cond(KIND.SENDER, 1)]],
    },
    {
      id: RECIPE_ID.permit2,
      batch: false,
      steps: [step(tokenIn, SEL.approve)],
      conds: [[cond(KIND.CONSTANT, 0, 0, 0, BigInt(PERMIT2))]],
    },
  ]
}

// ------------------------------------------------------------------ Pharos 0x53 envelope

const rlpUint = (v) => (BigInt(v) === 0n ? "0x" : numberToHex(BigInt(v)))
const rlpAddr = (a) => (a ? getAddress(a).toLowerCase() : "0x")

/** Sign a type-0x53 sponsored transaction. Only the sender signs; the payer authorizes on chain via willPay. */
export async function signSponsored(account, tx) {
  const fields = [
    rlpUint(tx.chainId),
    rlpUint(tx.nonce),
    rlpUint(tx.maxPriorityFeePerGas),
    rlpUint(tx.maxFeePerGas),
    rlpUint(tx.gasLimit),
    rlpAddr(tx.to),
    rlpUint(tx.value ?? 0n),
    tx.data ?? "0x",
    [],
    rlpAddr(tx.payer),
    tx.payerData ?? "0x",
  ]
  const digest = keccak256(concat(["0x53", toRlp(fields)]))
  const sig = await account.sign({ hash: digest })
  const r = BigInt(sig.slice(0, 66))
  const s = BigInt("0x" + sig.slice(66, 130))
  const v = parseInt(sig.slice(130, 132), 16)
  const yParity = v >= 27 ? v - 27 : v
  const raw = concat(["0x53", toRlp([...fields, rlpUint(yParity), rlpUint(r), rlpUint(s)])])
  return { raw, hash: keccak256(raw), digest }
}

export const WILLPAY_CTX = {
  type: "tuple",
  components: [
    { name: "chainId", type: "uint256" },
    { name: "sender", type: "address" },
    { name: "nonce", type: "uint64" },
    { name: "gasLimit", type: "uint64" },
    { name: "maxFeePerGas", type: "uint256" },
    { name: "effectivePriorityFeePerGas", type: "uint256" },
    {
      name: "calls",
      type: "tuple[]",
      components: [
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "data", type: "bytes" },
      ],
    },
    { name: "payerData", type: "bytes" },
  ],
}

export const short = (h) => `${h.slice(0, 10)}…${h.slice(-6)}`
export { hexToBigInt, pad }
