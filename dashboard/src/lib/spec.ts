import { parseAbi, toFunctionSelector } from "viem"

/** Everything here is transcribed from docs/DESIGN.md and docs/RECIPES.md. */

export const REASONS = [
  { code: 0, name: "Approved", meaning: "Paid" },
  { code: 1, name: "SenderMismatch", meaning: "Caller is not the sender the context describes" },
  { code: 2, name: "WrongChain", meaning: "Context is for another chain" },
  { code: 3, name: "Paused", meaning: "Sponsor paused by the owner" },
  { code: 4, name: "BadCall", meaning: "Not one call, or value attached" },
  { code: 5, name: "GasAboveCap", meaning: "Gas limit above the per-transaction cap" },
  { code: 6, name: "NotAllowed", meaning: "Plain account calling something off the single-call allowlist" },
  { code: 7, name: "UnknownExecutor", meaning: "Delegated to code that is not pinned" },
  { code: 8, name: "BadMode", meaning: "Not a self-call to execute in single-batch mode" },
  { code: 9, name: "InnerValue", meaning: "An inner call carries value" },
  { code: 10, name: "ForbiddenTarget", meaning: "An inner call targets the account, the sponsor or the registry" },
  { code: 11, name: "NotInRecipe", meaning: "Inner calls do not match the named recipe" },
  { code: 12, name: "ArgumentRefused", meaning: "An argument breaks a recipe condition" },
  { code: 13, name: "InsufficientQuota", meaning: "Sender's quota cannot cover the reservation" },
] as const

export type ReasonName = (typeof REASONS)[number]["name"]

export const SIGNATURES = {
  willPay: "willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))",
  execute: "execute(bytes32,bytes)",
  approve: "approve(address,uint256)",
  deposit: "deposit(uint256,address)",
  swap: "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
} as const

export const ABI = parseAbi([
  "function execute(bytes32 mode, bytes executionData)",
  "function approve(address spender, uint256 amount)",
  "function deposit(uint256 assets, address receiver)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
])

export const selectorOf = (sig: string) => toFunctionSelector(`function ${sig}`)

/** ERC-7821 mode words. Twofer accepts only the first. */
export const MODES = {
  single: ("0x01" + "00".repeat(31)) as `0x${string}`,
  opData: ("0x01000000000078210001" + "00".repeat(22)) as `0x${string}`,
  batchOfBatches: ("0x01000000000078210002" + "00".repeat(22)) as `0x${string}`,
} as const

export type Condition =
  | { index: number; is: "sender" }
  | { index: number; is: "constant"; value: string }
  | { index: number; is: "target-of-step"; step: number }
  | { index: number; is: "equals-arg"; step: number; arg: number }
  | { index: number; is: "path-starts-with"; value: string }

export type RecipeStep = { target: string; signature: string; args: Condition[] }
export type Recipe = { id: string; title: string; path: "batch" | "single"; steps: RecipeStep[]; rulesOut: string }

export const RECIPES: Recipe[] = [
  {
    id: "approve-swap-v1",
    title: "Approve + swap",
    path: "batch",
    steps: [
      {
        target: "$TOKEN_IN",
        signature: SIGNATURES.approve,
        args: [
          { index: 0, is: "target-of-step", step: 1 },
          { index: 1, is: "equals-arg", step: 1, arg: 0 },
        ],
      },
      {
        target: "$ROUTER",
        signature: SIGNATURES.swap,
        args: [
          { index: 2, is: "path-starts-with", value: "$TOKEN_IN" },
          { index: 3, is: "sender" },
        ],
      },
    ],
    rulesOut: "An approval to any other spender, an approval larger than the swap spends, a swap that pays someone else, a third call",
  },
  {
    id: "approve-deposit-v1",
    title: "Approve + deposit",
    path: "batch",
    steps: [
      {
        target: "$ASSET",
        signature: SIGNATURES.approve,
        args: [
          { index: 0, is: "target-of-step", step: 1 },
          { index: 1, is: "equals-arg", step: 1, arg: 0 },
        ],
      },
      { target: "$VAULT", signature: SIGNATURES.deposit, args: [{ index: 1, is: "sender" }] },
    ],
    rulesOut: "Depositing for someone else, an approval to anything but the vault, an approval larger than the deposit",
  },
  {
    id: "approve-permit2-v1",
    title: "Approve Permit2",
    path: "single",
    steps: [
      {
        target: "$TOKEN",
        signature: SIGNATURES.approve,
        args: [{ index: 0, is: "constant", value: "$PERMIT2" }],
      },
    ],
    rulesOut: "Any approval from a plain account to a spender other than Permit2",
  },
]

export const ARG_NAMES: Record<string, string[]> = {
  [SIGNATURES.approve]: ["spender", "amount"],
  [SIGNATURES.swap]: ["amountIn", "amountOutMin", "path", "to", "deadline"],
  [SIGNATURES.deposit]: ["assets", "receiver"],
}

export function describeCondition(c: Condition, recipe: Recipe): string {
  const name = (step: number, arg: number) => ARG_NAMES[recipe.steps[step].signature]?.[arg] ?? `arg ${arg}`
  switch (c.is) {
    case "sender":
      return "equals the sender"
    case "constant":
      return `equals ${c.value.replace("$", "")}`
    case "target-of-step":
      return `equals step ${c.step}'s target`
    case "equals-arg":
      return `equals step ${c.step}'s ${name(c.step, c.arg)}`
    case "path-starts-with":
      return `starts with ${c.value.replace("$", "")}`
  }
}
