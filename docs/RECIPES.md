# Recipes

> **Status: design stage.** The format below is the specification. No recipe is deployed yet.

A recipe is the exact batch a sponsor agrees to pay for: an ordered list of steps, each a `(target, selector)` pair, with conditions on the arguments that matter. Anything not described is refused.

## Contents

- [Format](#format)
- [Conditions](#conditions)
- [Recipe 1: approve + swap](#recipe-1-approve--swap)
- [Recipe 2: approve + deposit](#recipe-2-approve--deposit)
- [Recipe 3: approve Permit2 for a plain account](#recipe-3-approve-permit2-for-a-plain-account)
- [How a recipe reaches the chain](#how-a-recipe-reaches-the-chain)
- [Adding a recipe](#adding-a-recipe)

## Format

```json
{
  "id": "approve-swap-v1",
  "path": "batch",
  "steps": [
    {
      "target": "$TOKEN_IN",
      "selector": "approve(address,uint256)",
      "args": [
        { "index": 0, "is": "target-of-step", "step": 1 },
        { "index": 1, "is": "equals-arg", "step": 1, "arg": 0 }
      ]
    },
    {
      "target": "$ROUTER",
      "selector": "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
      "args": [
        { "index": 2, "is": "path-starts-with", "value": "$TOKEN_IN" },
        { "index": 3, "is": "sender" }
      ]
    }
  ]
}
```

`$NAMES` are filled from the deployment file when the recipe is compiled. `path` is `batch` for delegated accounts or `single` for plain accounts.

## Conditions

| Condition | Holds when | Used for |
|---|---|---|
| `sender` | The argument equals `ctx.sender` | Outputs and receivers go back to the user |
| `constant` | The argument equals a fixed value | A fixed spender such as Permit2 |
| `target-of-step` | The address argument equals the target of another step | The approve's spender is the router actually called |
| `equals-arg` | The argument equals an argument of another step | The approve amount equals what the next step spends |
| `max` | The argument is at most a fixed value | Caps per transaction |
| `path-starts-with` | The first element of an address array equals a value | The swap spends the token that was approved |

Conditions only read calldata the sponsor already holds in `ctx.calls`. None of them call another contract, so `willPay` stays deterministic.

## Recipe 1: approve + swap

| Step | Call | Conditions |
|---|---|---|
| 0 | `TOKEN_IN.approve(spender, amount)` | `spender` = step 1's target; `amount` = step 1's `amountIn` |
| 1 | `ROUTER.swapExactTokensForTokens(amountIn, amountOutMin, path, to, deadline)` | `path[0]` = `TOKEN_IN`; `to` = sender |

What it rules out: an approval to any other spender, an approval larger than the swap spends, a swap that pays someone else, a third call.

## Recipe 2: approve + deposit

| Step | Call | Conditions |
|---|---|---|
| 0 | `ASSET.approve(spender, amount)` | `spender` = step 1's target; `amount` = step 1's `assets` |
| 1 | `VAULT.deposit(assets, receiver)` | `receiver` = sender |

For any ERC-4626 vault: `deposit(uint256,address)`, selector `0x6e553f65`.

## Recipe 3: approve Permit2 for a plain account

| Step | Call | Conditions |
|---|---|---|
| 0 | `TOKEN.approve(spender, amount)` | `spender` = Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3` |

Path `single`. For accounts that do not delegate. After this one approval, swaps can use Permit2 signatures instead of new approvals. Permit2 is already deployed on Atlantic at its standard address.

## How a recipe reaches the chain

1. `twofer compile recipes/*.json --deployment deployments/atlantic.json` resolves names, turns signatures into selectors and conditions into fixed-size rule words.
2. The owner calls `setRecipe(id, rules)`. The sponsor stores the rule words and emits `RecipeSet(id, rulesHash)`.
3. Every `Approved` event carries the `policyHash` it was checked against, so a receipt says exactly which rules paid for it.

## Adding a recipe

A recipe is a trust decision about the contracts it names. Before adding one:

- the targets are verified contracts whose source matches the deployed bytecode;
- the conditions leave no allowance behind and send no output to anyone but the sender;
- a test shows each condition refusing a batch that breaks it.
