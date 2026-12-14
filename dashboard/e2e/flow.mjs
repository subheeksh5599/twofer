// End-to-end run of the console with a wallet injected into the page. The signer stays in node:
// the page's window.ethereum forwards every request to node over a Playwright bridge, and node
// reads the wallet key from ../../.env (WALLET_KEY_NAME, default PRIVATE_KEY_C) at run time.
//
//   PLAYWRIGHT_DIR=/path/to/node_modules node e2e/flow.mjs [baseUrl]
//
// Writes e2e/last-run.json with every transaction hash the run produced.
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(here, "../package.json"))
const { createWalletClient, createPublicClient, http, defineChain } = require("viem")
const { privateKeyToAccount } = require("viem/accounts")
const pwDir = process.env.PLAYWRIGHT_DIR
if (!pwDir) throw new Error("Set PLAYWRIGHT_DIR to a node_modules folder that contains playwright")
const { chromium } = createRequire(join(pwDir, "x.js"))("playwright")

const BASE = process.argv[2] ?? "http://localhost:8817"
const RPC = "https://atlantic.dplabs-internal.com"
const env = Object.fromEntries(
  readFileSync(join(here, "../../.env"), "utf8")
    .split("\n")
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
)
const account = privateKeyToAccount(env[process.env.WALLET_KEY_NAME ?? "PRIVATE_KEY_C"])
const chain = defineChain({ id: 688689, name: "Pharos Atlantic", nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } })
const wc = createWalletClient({ account, chain, transport: http(RPC) })
const pub = createPublicClient({ chain, transport: http(RPC) })

const run = { base: BASE, wallet: account.address, startedAt: new Date().toISOString(), walletTxs: [], steps: [] }
const step = (name, data = {}) => {
  run.steps.push({ name, at: new Date().toISOString(), ...data })
  console.log(`- ${name}`, Object.keys(data).length ? JSON.stringify(data) : "")
  writeFileSync(join(here, "last-run.json"), JSON.stringify(run, null, 2) + "\n")
}

async function bridge(method, params = []) {
  switch (method) {
    case "eth_requestAccounts":
    case "eth_accounts":
      return [account.address]
    case "eth_chainId":
      return "0xa8231"
    case "wallet_switchEthereumChain":
    case "wallet_addEthereumChain":
      return null
    case "eth_sendTransaction": {
      const t = params[0]
      const hash = await wc.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n })
      run.walletTxs.push(hash)
      return hash
    }
    default: {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })
      const j = await r.json()
      if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code })
      return j.result
    }
  }
}

const SHIM = `(() => {
  const provider = {
    isMetaMask: true,
    request: ({ method, params }) => window.__walletBridge(method, params ?? []).then((r) => { if (r && r.__error) throw Object.assign(new Error(r.__error), { code: r.code }); return r }),
    on() {}, removeListener() {},
  };
  window.ethereum = provider;
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "e2e-wallet", name: "E2E Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "dev.twofer.e2e" }, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();`

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
await ctx.exposeFunction("__walletBridge", async (m, p) => {
  try {
    return await bridge(m, p)
  } catch (e) {
    return { __error: e.message, code: e.code }
  }
})
await ctx.addInitScript(SHIM)
const page = await ctx.newPage()
const bad = []
page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`))
page.on("pageerror", (e) => bad.push(`pageerror ${e.message}`))

const waitFor = async (fn, what, ms = 120_000) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await fn()) return
    await page.waitForTimeout(800)
  }
  throw new Error(`timed out waiting for ${what}`)
}
const button = (name) => page.getByRole("button", { name, exact: false })
const enabled = (name) => waitFor(async () => (await button(name).count()) > 0 && (await button(name).first().isEnabled()), `${name} enabled`)
const lastLog = () => page.locator("ol li").first().innerText()
const txCount = () => page.locator('a[href*="/tx/"]').count()

try {
  await page.goto(`${BASE}/dashboard/#/app`)
  await page.evaluate(() => localStorage.removeItem("twofer.account.v1"))
  await page.reload()
  await button("Connect wallet").first().click()
  await waitFor(async () => (await page.getByText(account.address.slice(0, 6)).count()) > 0, "wallet connected")
  step("connected", { wallet: account.address })

  await button("Create account").click()
  const twofer = (await page.locator("main >> text=/0x[0-9a-fA-F]{40}/").first().innerText()).trim()
  step("twofer account created", { twofer })

  await enabled("Fund activation gas")
  await button("Fund activation gas").click()
  await waitFor(async () => run.walletTxs.length >= 1 && (await txCount()) >= 1, "funding tx")
  step("wallet funded activation gas", { tx: run.walletTxs.at(-1) })

  await enabled("Activate")
  await button("Activate").last().click()
  await waitFor(async () => (await page.getByText("Delegated to TwoferExecutor").count()) > 0, "delegation")
  const code = await pub.getCode({ address: twofer })
  step("activated (type 0x04 from the account)", { code, log: await lastLog() })

  await enabled("Drip 100 TWIN")
  const before = run.walletTxs.length
  await button("Drip 100 TWIN").click()
  await waitFor(async () => run.walletTxs.length > before && (await page.getByText(/^Next drip at/).count()) > 0, "drip")
  step("faucet drip", { tx: run.walletTxs.at(-1) })

  // an attack is refused before anything is signed
  await page.getByRole("button", { name: "Approve 10× the amount" }).click()
  await waitFor(async () => (await page.getByText("TwoferSponsor refuses").count()) > 0, "refusal")
  const refusal = await page.locator("[aria-live=polite]").innerText()
  const sendDisabled = !(await button("Send, TwoferSponsor pays").isEnabled())
  step("over-approval refused by the deployed sponsor", { refusal, sendDisabled })
  await page.getByRole("button", { name: "Honest batch" }).click()
  await waitFor(async () => (await page.getByText("TwoferSponsor would pay").count()) > 0, "approval")
  step("honest batch approved by preflight")

  // TwoferSponsor as payer: the node's answer depends on the vault
  await button("Send, TwoferSponsor pays").click()
  await waitFor(async () => (await page.locator("[role=alert]").count()) > 0 || (await page.getByText("TwoferSponsor pays").locator("xpath=..").getByText("Confirmed").count()) > 0, "twofer send result")
  const alert = (await page.locator("[role=alert]").count()) ? await page.locator("[role=alert]").innerText() : null
  step("send with TwoferSponsor as payer", { nodeAnswer: alert ?? "confirmed", log: alert ? null : await lastLog() })

  await enabled("Send, public faucet sponsor pays")
  await button("Send, public faucet sponsor pays").click()
  await waitFor(async () => (await page.locator("ol li").first().innerText()).includes("public faucet sponsor pays") && (await lastLog()).includes("PHRS change"), "public payer send", 150_000)
  const log = await lastLog()
  const sponsoredTx = await page.locator("ol li").first().locator('a[href*="/tx/"]').getAttribute("href")
  step("approve + swap as one 0x53, public faucet sponsor pays", { log, tx: sponsoredTx?.split("/tx/")[1] })

  // anyone can fund the sponsor's vault from the Manage page
  await page.goto(`${BASE}/dashboard/#/manage`)
  await button("Connect wallet").first().click().catch(() => {})
  await waitFor(async () => (await page.locator("#lockFor-phrs").count()) > 0, "manage page")
  await page.fill("#lockFor-phrs", "0.001")
  await waitFor(async () => (await page.getByText(/Simulated as .*succeeds/).count()) > 0, "lockFor simulation")
  await page.locator("section", { hasText: "Fund the sponsor’s vault" }).getByRole("button", { name: "Send with wallet" }).click()
  await waitFor(async () => (await page.locator("section", { hasText: "Fund the sponsor’s vault" }).getByText("Confirmed").count()) > 0, "lockFor confirmed")
  step("wallet locked 0.001 PHRS for TwoferSponsor", { tx: run.walletTxs.at(-1) })
  const ownerOnly = await page.locator("section", { hasText: "Pause or resume" }).getByRole("button", { name: "Send with wallet" }).isEnabled()
  step("owner actions disabled for a non-owner wallet", { pauseEnabled: ownerOnly })

  // inspect the sponsored transaction
  await page.goto(`${BASE}/dashboard/#/inspect?tx=${sponsoredTx.split("/tx/")[1]}`)
  await waitFor(async () => (await page.getByText("What TwoferSponsor decides").count()) > 0, "inspect")
  await page.waitForTimeout(1500)
  step("inspect", { text: (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 600) })
  await page.screenshot({ path: join(here, "last-run.png"), fullPage: false })
} catch (e) {
  step("FAILED", { error: e.message })
  await page.screenshot({ path: join(here, "failure.png") })
  process.exitCode = 1
} finally {
  run.httpErrors = bad
  run.finishedAt = new Date().toISOString()
  writeFileSync(join(here, "last-run.json"), JSON.stringify(run, null, 2) + "\n")
  await browser.close()
}
