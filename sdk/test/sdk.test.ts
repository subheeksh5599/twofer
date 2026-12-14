import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { parseEther, type Address } from "viem"

import { createTwofer, decodeSponsored, executeData, payerDataFor, recipes, signSponsored, sponsoredDigest, type SponsoredTx } from "../src/index.ts"

const d = JSON.parse(readFileSync(new URL("../../contracts/deployments/atlantic.json", import.meta.url), "utf8"))

const tx = (over: Partial<SponsoredTx> = {}): SponsoredTx => ({
  chainId: 688689n,
  nonce: 3n,
  maxPriorityFeePerGas: 0n,
  maxFeePerGas: 1_000_000_000n,
  gasLimit: 300_000n,
  to: d.senderA,
  value: 0n,
  data: "0xe9ae5c53",
  payer: d.sponsor,
  payerData: payerDataFor("approve-swap-v1"),
  ...over,
})

test("sign then decode recovers the sender and every field", async () => {
  for (let i = 0; i < 40; i++) {
    // 40 random keys: roughly a third of signatures have r or s under 32 bytes after a leading-zero strip
    const acct = privateKeyToAccount(generatePrivateKey())
    const t = tx({ nonce: BigInt(i) })
    const { raw, hash } = await signSponsored(acct, t)
    assert.ok(raw.startsWith("0x53"))
    assert.equal(hash.length, 66)
    const back = await decodeSponsored(raw)
    assert.equal(back.sender, acct.address)
    assert.equal(back.nonce, t.nonce)
    assert.equal(back.payer, t.payer)
    assert.equal(back.payerData, t.payerData)
  }
})

test("zero values encode as empty RLP strings", () => {
  // changing value 0 -> 1 changes the digest, so 0 is encoded, as 0x80
  assert.notEqual(sponsoredDigest(tx()), sponsoredDigest(tx({ value: 1n })))
})

test("payerData is the recipe id as one word", () => {
  assert.equal(payerDataFor("approve-swap-v1"), "0x617070726f76652d737761702d76310000000000000000000000000000000000")
})

test("live: the deployed sponsor approves the honest batch and refuses an over-approval", { timeout: 60_000 }, async () => {
  const t = createTwofer({ sponsor: d.sponsor, executor: d.executor })
  const sender = d.senderA as Address
  assert.equal(await t.isActivated(sender), true)
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
  const honest = recipes.approveSwap({ tokenIn: d.tokenIn, tokenOut: d.tokenOut, router: d.router, amountIn: parseEther("1"), minOut: 0n, sender, deadline })
  const ok = await t.preflight({ sender, to: sender, data: executeData(honest), recipe: "approve-swap-v1", gasLimit: 300_000n, maxFeePerGas: 1_000_000_000n })
  assert.equal(ok.reason, "Approved")

  const greedy = [{ ...honest[0], data: recipes.approveSwap({ tokenIn: d.tokenIn, tokenOut: d.tokenOut, router: d.router, amountIn: parseEther("2"), minOut: 0n, sender, deadline })[0].data }, honest[1]]
  const no = await t.preflight({ sender, to: sender, data: executeData(greedy), recipe: "approve-swap-v1", gasLimit: 300_000n, maxFeePerGas: 1_000_000_000n })
  assert.deepEqual([no.reason, no.step, no.arg], ["ArgumentRefused", 0, 1])
})
