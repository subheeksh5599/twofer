import { decodeAbiParameters, decodeFunctionData, getAddress, isAddressEqual, type Hex } from "viem"

import { classifyCode } from "./chain"
import { ABI, MODES, RECIPES, SIGNATURES, selectorOf, type Condition, type Recipe, type ReasonName } from "./spec"

/**
 * The TwoferSponsor decision rule from docs/DESIGN.md, steps 1 to 10 in their fixed
 * order, run over real ABI-encoded calldata. The steps that read TwoferSponsor's
 * storage (pause flag, quota) run when the caller passes those reads in, and are
 * reported as not run otherwise, never guessed.
 */

export type Call = { to: `0x${string}`; value: bigint; data: Hex }

export type Context = {
  caller: `0x${string}`
  chainId: number
  sender: `0x${string}`
  nonce: number
  gasLimit: bigint
  maxFeePerGas: bigint
  calls: Call[]
  payerData: string // recipe id
}

export type Environment = {
  senderCode: string
  /** Executors whose delegation the sponsor accepts, with the codehash read from the chain. */
  pinned: { address: `0x${string}`; codehash: Hex }[]
  delegateCodehash: Hex | null
  gasCap: bigint
  /** Recipe placeholders resolved to addresses, as the compiler would from a deployment file. */
  names: Record<string, `0x${string}`>
  /** Addresses an inner call may never target besides the sender. Empty while undeployed. */
  forbidden: { label: string; address: `0x${string}` }[]
  /** TwoferSponsor.paused(), read from the chain. */
  paused?: boolean
  /** TwoferSponsor.quota(sender), read from the chain. */
  quota?: bigint
}

export type StepStatus = "pass" | "fail" | "skipped"
export type StepResult = { step: number; title: string; status: StepStatus; detail: string }
export type Verdict = {
  steps: StepResult[]
  reason: ReasonName | null
  failAt: number | null
  /** Where in the batch the refusal points, when it does. */
  pointer?: { call: number; arg?: string }
  reserveWei: bigint
  innerCalls: Call[]
}

const APPROVE = selectorOf(SIGNATURES.approve)
const SWAP = selectorOf(SIGNATURES.swap)
const DEPOSIT = selectorOf(SIGNATURES.deposit)
const EXECUTE = selectorOf(SIGNATURES.execute)
const ARG_NAMES: Record<string, string[]> = {
  [APPROVE]: ["spender", "amount"],
  [SWAP]: ["amountIn", "amountOutMin", "path", "to", "deadline"],
  [DEPOSIT]: ["assets", "receiver"],
}

const eq = (a: string, b: string) => isAddressEqual(getAddress(a), getAddress(b))

function decodeArgs(data: Hex): readonly unknown[] | null {
  try {
    return decodeFunctionData({ abi: ABI, data }).args ?? []
  } catch {
    return null
  }
}

export function runRule(ctx: Context, env: Environment): Verdict {
  const steps: StepResult[] = []
  const reserveWei = ctx.gasLimit * ctx.maxFeePerGas
  let innerCalls: Call[] = []
  const done = (reason: ReasonName | null, failAt: number | null, pointer?: Verdict["pointer"]): Verdict => ({
    steps,
    reason,
    failAt,
    pointer,
    reserveWei,
    innerCalls,
  })
  const pass = (step: number, title: string, detail: string) => steps.push({ step, title, status: "pass", detail })
  const fail = (step: number, title: string, detail: string) => steps.push({ step, title, status: "fail", detail })
  const fmt = (wei: bigint) => `${Number(wei) / 1e18} PHRS`
  /** Step 9. True when it passes or could not run. */
  const quotaStep = () => {
    const title = "Quota covers the reservation"
    if (env.quota === undefined) {
      skip(9, title, "The sender’s quota was not read")
      return true
    }
    if (env.quota < reserveWei) {
      fail(9, title, `Quota ${fmt(env.quota)} is below the reservation ${fmt(reserveWei)}`)
      return false
    }
    pass(9, title, `Quota ${fmt(env.quota)} covers ${fmt(reserveWei)}`)
    return true
  }
  const skip = (step: number, title: string, detail: string) => steps.push({ step, title, status: "skipped", detail })

  // 1
  if (!eq(ctx.caller, ctx.sender)) {
    fail(1, "Caller is the sender", "willPay is called as the sender; this caller is someone else")
    return done("SenderMismatch", 1)
  }
  pass(1, "Caller is the sender", "msg.sender equals ctx.sender")

  // 2
  if (ctx.chainId !== 688689) {
    fail(2, "Chain id is 688689", `The context names chain ${ctx.chainId}`)
    return done("WrongChain", 2)
  }
  pass(2, "Chain id is 688689", "Read from the node")

  // 3
  if (env.paused === undefined) skip(3, "Sponsor not paused", "The pause flag was not read")
  else if (env.paused) {
    fail(3, "Sponsor not paused", "TwoferSponsor.paused() is true")
    return done("Paused", 3)
  } else pass(3, "Sponsor not paused", "TwoferSponsor.paused() is false")

  // 4
  if (ctx.calls.length !== 1 || ctx.calls[0].value !== 0n) {
    fail(4, "One call, no value", ctx.calls.length !== 1 ? `${ctx.calls.length} calls in the transaction` : "The call carries value")
    return done("BadCall", 4)
  }
  pass(4, "One call, no value", "Exactly one call with value 0, as the 0x53 spec requires")

  // 5
  if (ctx.gasLimit > env.gasCap) {
    fail(5, "Gas limit under the cap", `${ctx.gasLimit.toLocaleString("en-US")} is above the cap of ${env.gasCap.toLocaleString("en-US")}`)
    return done("GasAboveCap", 5)
  }
  pass(5, "Gas limit under the cap", `${ctx.gasLimit.toLocaleString("en-US")} of ${env.gasCap.toLocaleString("en-US")}`)

  // 6
  const call = ctx.calls[0]
  const code = classifyCode(env.senderCode)
  const recipe: Recipe | undefined = RECIPES.find((r) => r.id === ctx.payerData)
  if (code.kind === "contract") {
    fail(6, "Sender code is empty or a delegation", `The sender holds ${code.bytes} bytes of contract code; the 0x53 spec rejects it`)
    return done("NotAllowed", 6)
  }
  if (code.kind === "empty") {
    const sel = call.data.slice(0, 10)
    const args = decodeArgs(call.data)
    const ok =
      recipe?.path === "single" &&
      sel === APPROVE &&
      eq(call.to, env.names.$TOKEN ?? call.to) &&
      args !== null &&
      eq(String(args[0]), env.names.$PERMIT2)
    if (!ok) {
      fail(6, "Plain account: call on the allowlist", "The only call a plain account can have sponsored is approve(token, Permit2)")
      return done("NotAllowed", 6, { call: 0, arg: sel === APPROVE ? "spender" : undefined })
    }
    pass(6, "Plain account: call on the allowlist", "approve(token, Permit2), recipe approve-permit2-v1")
    skip(7, "Self-call in single-batch mode", "Plain path: no batch")
    skip(8, "Batch matches the recipe", "Plain path: no batch")
    if (!quotaStep()) return done("InsufficientQuota", 9)
    return done(null, null)
  }
  const pin = env.pinned.find((p) => eq(p.address, code.delegate))
  if (!pin) {
    fail(6, "Delegate is a pinned executor", `Delegated to ${code.delegate}, which the sponsor has not pinned`)
    return done("UnknownExecutor", 6)
  }
  if (env.delegateCodehash === null || env.delegateCodehash !== pin.codehash) {
    fail(6, "Delegate is a pinned executor", "The delegate’s codehash differs from the pinned one")
    return done("UnknownExecutor", 6)
  }
  pass(6, "Delegate is a pinned executor", `0xef0100 + ${code.delegate}, codehash matches`)

  // 7
  let decoded: { mode: Hex; executionData: Hex } | null = null
  if (call.data.slice(0, 10) === EXECUTE) {
    const d = decodeArgs(call.data)
    if (d) decoded = { mode: d[0] as Hex, executionData: d[1] as Hex }
  }
  if (!eq(call.to, ctx.sender) || !decoded || decoded.mode.toLowerCase() !== MODES.single) {
    const why = !eq(call.to, ctx.sender)
      ? "The call does not target the sender’s own account"
      : !decoded
        ? "The call is not execute(bytes32,bytes)"
        : "The mode word is not 0x01 followed by 31 zero bytes"
    fail(7, "Self-call in single-batch mode", why)
    return done("BadMode", 7)
  }
  pass(7, "Self-call in single-batch mode", "execute(0x01…00, executionData) on the sender’s own address")

  // 8
  try {
    const [list] = decodeAbiParameters(
      [{ type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }],
      decoded.executionData,
    )
    innerCalls = list.map((c) => ({ to: c.to, value: c.value, data: c.data }))
  } catch {
    fail(8, "Batch matches the recipe", "executionData does not decode as Call[]")
    return done("NotInRecipe", 8)
  }
  const title8 = recipe ? `Batch matches ${recipe.id}` : "Batch matches the recipe"
  if (!recipe || recipe.path !== "batch") {
    fail(8, title8, `payerData names "${ctx.payerData}", which is not a batch recipe`)
    return done("NotInRecipe", 8)
  }
  if (innerCalls.length < 1 || innerCalls.length > 4) {
    fail(8, title8, `${innerCalls.length} inner calls; 1 to 4 are allowed`)
    return done("NotInRecipe", 8)
  }
  const argsOf = innerCalls.map((c) => decodeArgs(c.data))
  for (let i = 0; i < innerCalls.length; i++) {
    const c = innerCalls[i]
    if (c.value !== 0n) {
      fail(8, title8, `Inner call ${i} carries ${c.value.toString()} wei`)
      return done("InnerValue", 8, { call: i })
    }
    const banned = [{ label: "the sender", address: ctx.sender }, ...env.forbidden].find((f) => eq(c.to, f.address))
    if (banned) {
      fail(8, title8, `Inner call ${i} targets ${banned.label}`)
      return done("ForbiddenTarget", 8, { call: i })
    }
    const want = recipe.steps[i]
    if (!want) {
      fail(8, title8, `Inner call ${i} is an extra step the recipe does not have`)
      return done("NotInRecipe", 8, { call: i })
    }
    const sel = c.data.slice(0, 10)
    if (!eq(c.to, env.names[want.target]) || sel !== selectorOf(want.signature) || argsOf[i] === null) {
      fail(8, title8, `Inner call ${i} is not ${want.target.replace("$", "")}.${want.signature.split("(")[0]}`)
      return done("NotInRecipe", 8, { call: i })
    }
    for (const cond of want.args) {
      const name = ARG_NAMES[sel]?.[cond.index] ?? `arg ${cond.index}`
      const v = argsOf[i]![cond.index]
      if (!holds(cond, v, { ctx, env, innerCalls, argsOf })) {
        fail(8, title8, `Call ${i}, ${name}: ${explain(cond, v, { innerCalls, argsOf, env })}`)
        return done("ArgumentRefused", 8, { call: i, arg: name })
      }
    }
  }
  if (innerCalls.length < recipe.steps.length) {
    fail(8, title8, `The batch has ${innerCalls.length} of the recipe’s ${recipe.steps.length} steps`)
    return done("NotInRecipe", 8)
  }
  pass(8, title8, `${innerCalls.length} inner calls, every condition holds`)

  // 9
  if (!quotaStep()) return done("InsufficientQuota", 9)
  return done(null, null)
}

type Scope = { ctx?: Context; env: Environment; innerCalls: Call[]; argsOf: (readonly unknown[] | null)[] }

function holds(c: Condition, v: unknown, s: Scope & { ctx: Context }): boolean {
  switch (c.is) {
    case "sender":
      return typeof v === "string" && eq(v, s.ctx.sender)
    case "constant":
      return typeof v === "string" && eq(v, s.env.names[c.value])
    case "target-of-step":
      return typeof v === "string" && s.innerCalls[c.step] !== undefined && eq(v, s.innerCalls[c.step].to)
    case "equals-arg":
      return s.argsOf[c.step]?.[c.arg] === v
    case "path-starts-with":
      return Array.isArray(v) && v.length > 0 && eq(String(v[0]), s.env.names[c.value])
  }
}

function explain(c: Condition, v: unknown, s: Omit<Scope, "ctx">): string {
  switch (c.is) {
    case "sender":
      return `sends the output to ${String(v)}, not the sender`
    case "constant":
      return `is ${String(v)}, must be ${c.value.replace("$", "")}`
    case "target-of-step":
      return `is ${String(v)}, must be the next call’s target ${s.innerCalls[c.step]?.to}`
    case "equals-arg": {
      const other = s.argsOf[c.step]?.[c.arg]
      const extra = typeof v === "bigint" && typeof other === "bigint" && v > other ? `; ${(v - other).toString()} would stay approved` : ""
      return `is ${String(v)}, must equal ${String(other)}${extra}`
    }
    case "path-starts-with":
      return "the swap path does not start with the approved token"
  }
}
