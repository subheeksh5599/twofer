import { describe, expect, it } from "vitest"
import { keccak256 } from "viem"

import { applyPreset, build, defaultForm, ROUTER, TOKEN_IN, PRESETS, VAULT } from "./batch"
import { classifyCode } from "./chain"
import { runRule, type Environment } from "./rule"
import { MODES, selectorOf, SIGNATURES } from "./spec"

const SENDER = "0x58422D77a897F0372ce441EBF72E79120679A25d"
const DELEGATE = "0xb1ee3cc528fa525b304562549b7716429a0937d5"
const DELEGATE_CODE = "0x6080604052"
const env = (over: Partial<Environment> = {}): Environment => ({
  senderCode: "0xef0100" + DELEGATE.slice(2),
  pinned: [{ address: "0xb1Ee3cC528fa525b304562549b7716429a0937d5", codehash: keccak256(DELEGATE_CODE) }],
  delegateCodehash: keccak256(DELEGATE_CODE),
  gasCap: 1_000_000n,
  names: {
    $TOKEN_IN: TOKEN_IN,
    $ROUTER: ROUTER,
    $ASSET: TOKEN_IN,
    $VAULT: VAULT,
    $TOKEN: TOKEN_IN,
    $PERMIT2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  },
  forbidden: [],
  ...over,
})
const check = (form = defaultForm(SENDER), e = env()) => {
  const b = build(form, 1_800_000_000n)
  return runRule({ ...b.ctx, chainId: 688689, nonce: 1, maxFeePerGas: 10_000_000_000n }, e)
}

describe("selectors match docs/EVIDENCE.md", () => {
  it.each([
    [SIGNATURES.willPay, "0x1e0cf379"],
    [SIGNATURES.execute, "0xe9ae5c53"],
    [SIGNATURES.approve, "0x095ea7b3"],
    [SIGNATURES.deposit, "0x6e553f65"],
    [SIGNATURES.swap, "0x38ed1739"],
  ])("%s", (sig, sel) => expect(selectorOf(sig)).toBe(sel))
})

describe("code classification", () => {
  it("reads the recorded delegation designator", () => {
    expect(classifyCode("0xef0100b1ee3cc528fa525b304562549b7716429a0937d5")).toEqual({
      kind: "delegated",
      delegate: "0xb1Ee3cC528fa525b304562549b7716429a0937d5",
    })
  })
  it("empty and contract code", () => {
    expect(classifyCode("0x").kind).toBe("empty")
    expect(classifyCode("0x6080").kind).toBe("contract")
  })
})

describe("decision rule", () => {
  it("refuses when the sponsor reads as paused", () => {
    expect(check(undefined, env({ paused: true })).reason).toBe("Paused")
  })
  it("refuses when the sender's quota is below the reservation, passes when it covers it", () => {
    expect(check(undefined, env({ paused: false, quota: 1n })).reason).toBe("InsufficientQuota")
    const v = check(undefined, env({ paused: false, quota: 10n ** 18n }))
    expect(v.reason).toBeNull()
    expect(v.steps.filter((s) => s.status === "skipped")).toHaveLength(0)
  })
  it("passes the honest approve + swap and reserves gasLimit x maxFeePerGas", () => {
    const v = check()
    expect(v.reason).toBeNull()
    expect(v.reserveWei).toBe(300_000n * 10_000_000_000n)
    expect(v.steps.map((s) => s.status)).toEqual(["pass", "pass", "skipped", "pass", "pass", "pass", "pass", "pass", "skipped"])
  })

  it.each(PRESETS.map((p) => [p.label, p] as const))("%s gives its expected verdict", (_, p) => {
    const v = check(applyPreset(defaultForm(SENDER), p))
    expect(v.reason ?? "Passes").toBe(p.expect)
  })

  it("names the leftover allowance on an over-approval", () => {
    const v = check({ ...defaultForm(SENDER), approveAmount: "150" })
    expect(v.pointer).toEqual({ call: 0, arg: "amount" })
    expect(v.steps.at(-1)!.detail).toContain("50 would stay approved")
  })

  it("refuses a caller that is not the sender", () => {
    expect(check({ ...defaultForm(SENDER), caller: "0x000000000000000000000000000000000000dead" }).reason).toBe("SenderMismatch")
  })

  it("refuses an unpinned delegate and a changed codehash", () => {
    expect(check(undefined, env({ pinned: [] })).reason).toBe("UnknownExecutor")
    expect(check(undefined, env({ delegateCodehash: keccak256("0x00") })).reason).toBe("UnknownExecutor")
  })

  it("refuses a gas limit above the cap", () => {
    expect(check({ ...defaultForm(SENDER), gasLimit: "2000000" }).reason).toBe("GasAboveCap")
  })

  it("refuses a call that is not a self-call", () => {
    expect(check({ ...defaultForm(SENDER), callTo: "target" }).reason).toBe("BadMode")
    expect(check({ ...defaultForm(SENDER), mode: "batchOfBatches" }).reason).toBe("BadMode")
  })

  it("refuses an inner call aimed at the account itself", () => {
    expect(check({ ...defaultForm(SENDER), token: SENDER }, env({ names: { ...env().names, $TOKEN_IN: SENDER } })).reason).toBe("ForbiddenTarget")
  })

  it("plain accounts: only approve(token, Permit2)", () => {
    const plain = env({ senderCode: "0x" })
    const ok = { ...defaultForm(SENDER), recipe: "approve-permit2-v1" as const, spender: "0x000000000022D473030F116dDEE9F6B43aC78BA3" }
    expect(check(ok, plain).reason).toBeNull()
    expect(check({ ...ok, spender: ROUTER }, plain).reason).toBe("NotAllowed")
    expect(check(defaultForm(SENDER), plain).reason).toBe("NotAllowed")
  })

  it("rejects senders holding contract code", () => {
    expect(check(undefined, env({ senderCode: "0x6080604052" })).reason).toBe("NotAllowed")
  })

  it("the mode word is 0x01 followed by 31 zero bytes", () => {
    expect(MODES.single).toBe("0x01" + "00".repeat(31))
    expect(MODES.single.length).toBe(66)
    expect(MODES.opData.length).toBe(66)
  })
})
