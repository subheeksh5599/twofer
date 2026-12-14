import { encodeAbiParameters, encodeFunctionData, getAddress, type Hex } from "viem"

import type { Call, Context } from "./rule"
import { ABI, MODES } from "./spec"

/**
 * Builds the exact transaction the Twofer SDK would sign: the inner calls,
 * ERC-7821 executionData, and the single execute() call to the sender's own
 * address. Inputs are what a user would type; nothing here is a chain read.
 */

export type Form = {
  recipe: "approve-swap-v1" | "approve-deposit-v1" | "approve-permit2-v1"
  sender: string
  caller: string
  token: string
  target: string // router or vault
  spender: string
  approveAmount: string
  spendAmount: string
  minOut: string
  recipient: string
  extraCall: boolean
  innerValue: string
  mode: keyof typeof MODES
  callTo: "self" | "target"
  gasLimit: string
  gasCap: string
}

/** Clearly synthetic placeholders: the rule only compares these, it never calls them. */
export const EXAMPLE_TOKEN = "0x00000000000000000000000000000000000070c1"
export const EXAMPLE_ROUTER = "0x0000000000000000000000000000000000007047"
export const EXAMPLE_TOKEN_OUT = "0x00000000000000000000000000000000000070c2"

export type Preset = { id: string; label: string; expect: string; patch: (f: Form) => Partial<Form> }

export const PRESETS: Preset[] = [
  { id: "honest-swap", label: "Approve 100, swap 100", expect: "Passes", patch: () => ({ recipe: "approve-swap-v1" }) },
  {
    id: "over-approve",
    label: "Approve 150, swap 100",
    expect: "ArgumentRefused",
    patch: () => ({ recipe: "approve-swap-v1", approveAmount: "150" }),
  },
  {
    id: "wrong-spender",
    label: "Approve to another spender",
    expect: "ArgumentRefused",
    patch: () => ({ recipe: "approve-swap-v1", spender: "0x000000000000000000000000000000000000bad1" }),
  },
  {
    id: "redirect",
    label: "Swap output to another address",
    expect: "ArgumentRefused",
    patch: () => ({ recipe: "approve-swap-v1", recipient: "0x000000000000000000000000000000000000bad2" }),
  },
  { id: "smuggle", label: "A third call smuggled in", expect: "NotInRecipe", patch: () => ({ recipe: "approve-swap-v1", extraCall: true }) },
  { id: "value", label: "Inner call carries value", expect: "InnerValue", patch: () => ({ recipe: "approve-swap-v1", innerValue: "1" }) },
  { id: "opdata", label: "Batch with opData", expect: "BadMode", patch: () => ({ recipe: "approve-swap-v1", mode: "opData" }) },
  { id: "deposit", label: "Approve + deposit", expect: "Passes", patch: () => ({ recipe: "approve-deposit-v1" }) },
]

export function defaultForm(sender: string): Form {
  return {
    recipe: "approve-swap-v1",
    sender,
    caller: sender,
    token: EXAMPLE_TOKEN,
    target: EXAMPLE_ROUTER,
    spender: EXAMPLE_ROUTER,
    approveAmount: "100",
    spendAmount: "100",
    minOut: "95",
    recipient: sender,
    extraCall: false,
    innerValue: "0",
    mode: "single",
    callTo: "self",
    gasLimit: "300000",
    gasCap: "1000000",
  }
}

export function applyPreset(form: Form, p: Preset): Form {
  const base = defaultForm(form.sender)
  const next = { ...base, gasLimit: form.gasLimit, gasCap: form.gasCap, ...p.patch(base) }
  if (next.recipe === "approve-deposit-v1") next.target = next.spender = "0x0000000000000000000000000000000000004626"
  return next
}

const big = (s: string) => {
  const t = s.trim()
  if (!/^\d+$/.test(t)) throw new Error(`"${s}" is not a whole number`)
  return BigInt(t)
}

export type Built = { inner: Call[]; executionData: Hex; outer: Call; ctx: Omit<Context, "chainId" | "maxFeePerGas" | "nonce"> }

export function build(f: Form, deadline: bigint): Built {
  const sender = getAddress(f.sender)
  const token = getAddress(f.token)
  const target = getAddress(f.target)
  const inner: Call[] = []

  if (f.recipe === "approve-permit2-v1") {
    const data = encodeFunctionData({ abi: ABI, functionName: "approve", args: [getAddress(f.spender), big(f.approveAmount)] })
    const outer: Call = { to: token, value: 0n, data }
    return { inner: [], executionData: "0x", outer, ctx: { caller: getAddress(f.caller), sender, gasLimit: big(f.gasLimit), calls: [outer], payerData: f.recipe } }
  }

  inner.push({
    to: token,
    value: big(f.innerValue),
    data: encodeFunctionData({ abi: ABI, functionName: "approve", args: [getAddress(f.spender), big(f.approveAmount)] }),
  })
  if (f.recipe === "approve-swap-v1") {
    inner.push({
      to: target,
      value: 0n,
      data: encodeFunctionData({
        abi: ABI,
        functionName: "swapExactTokensForTokens",
        args: [big(f.spendAmount), big(f.minOut), [token, EXAMPLE_TOKEN_OUT], getAddress(f.recipient), deadline],
      }),
    })
  } else {
    inner.push({
      to: target,
      value: 0n,
      data: encodeFunctionData({ abi: ABI, functionName: "deposit", args: [big(f.spendAmount), getAddress(f.recipient)] }),
    })
  }
  if (f.extraCall) {
    // the classic drain: a second, open-ended approval riding along
    inner.push({
      to: token,
      value: 0n,
      data: encodeFunctionData({ abi: ABI, functionName: "approve", args: ["0x000000000000000000000000000000000000bad3", 2n ** 256n - 1n] }),
    })
  }

  const executionData = encodeAbiParameters(
    [{ type: "tuple[]", components: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] }],
    [inner],
  )
  const outer: Call = {
    to: f.callTo === "self" ? sender : target,
    value: 0n,
    data: encodeFunctionData({ abi: ABI, functionName: "execute", args: [MODES[f.mode], executionData] }),
  }
  return { inner, executionData, outer, ctx: { caller: getAddress(f.caller), sender, gasLimit: big(f.gasLimit), calls: [outer], payerData: f.recipe } }
}
