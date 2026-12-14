# @twofer/sdk

Activate an account, build a recipe batch, ask the deployed sponsor whether it would pay, and send the batch as one Pharos type-`0x53` transaction.

```ts
import { createTwofer, recipes, TwoferRefused } from "@twofer/sdk"
import deployment from "../contracts/deployments/atlantic.json"

const twofer = createTwofer({ sponsor: deployment.sponsor, executor: deployment.executor })

// once per account: the user signs a 7702 authorization, a relayer pays for it
await twofer.activate({ account: user, relayer })

// approve exactly what the swap spends, swap, output back to the user
const calls = recipes.approveSwap({ tokenIn, tokenOut, router, amountIn, minOut, sender: user.address, deadline })

try {
  const { hash } = await twofer.send({ account: user, calls, recipe: "approve-swap-v1" })
} catch (e) {
  if (e instanceof TwoferRefused) console.log(e.preflight.reason, e.preflight.step, e.preflight.arg)
}
```

`send` calls the sponsor's `check()` from the sender first and throws `TwoferRefused` instead of sending a transaction the sponsor would decline, because a declined `0x53` is paid by the sender.

| Export | What it does |
|---|---|
| `createTwofer({ sponsor, executor })` | Client with `isActivated`, `activate`, `preflight`, `send`, `quota` |
| `recipes.approveSwap / approveDeposit / approvePermit2` | The calls each recipe allows |
| `executeData(calls)` | `execute(bytes32,bytes)` in ERC-7821 single-batch mode |
| `signSponsored(account, tx)` / `decodeSponsored(raw)` | The `0x53` envelope, with minimal RLP integers; decode recovers the signer |
| `REASONS` | Reason codes 0 to 13, in the contract's order |

Source is TypeScript with erasable types only; Node 22.6 or later runs it without a build step.

```bash
npm install
npm test   # envelope round trip over 40 random keys, and a live preflight against the deployed sponsor
```

The envelope encoder produces byte-identical output to `ops/lib.mjs`, which sent the accepted `0x53` at Atlantic block 34625189.
