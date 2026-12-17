# Twofer contracts

| Contract | What it does | Atlantic address |
|---|---|---|
| `TwoferSponsor` | The `willPay` policy. Plain accounts get one recipe (`approve` to Permit2). Accounts delegated to a pinned executor get batch recipes, checked call by call and argument by argument. `check()` runs the same rule without writing. | `0xa9ac01b437462b8Dff0B03C4cd70e2DD135Ff9E6` |
| `TwoferExecutor` | A storage-free ERC-7821 executor that an EIP-7702 account delegates to. Only the account itself can call `execute`. | `0x47854a7dc22e407387Ca342f97B1734DdAD55c50` |
| `TwoferTestToken` ×2, `TwoferTestSwap`, `TwoferTestVault` | A fixed-supply token pair, a 1:1 swap and a deposit vault, used to exercise the recipes on testnet | see [`deployments/atlantic.json`](deployments/atlantic.json) |
| `TwoferTokenFaucet` | 100 test tokens per address per hour, so anyone can try a recipe | `0x858279A8194846e43C49d10Fd4AC42e13138d855` |

Every transaction from the deployment is listed in `deployments/atlantic.json`. The console's Evidence page re-reads all of them from the chain.

## What `willPay` checks, in order

1. The caller is the sender (`SenderMismatch`).
2. Chain 688689 (`WrongChain`).
3. Not paused (`Paused`).
4. Exactly one outer call, carrying no value (`BadCall`).
5. Gas limit at or under the cap (`GasAboveCap`).
6. The sender's code picks the path. No code means the plain path: the call must match a single-step recipe (`NotAllowed`). A delegation designator means the batch path: the delegate's live codehash must equal its pin (`UnknownExecutor`). Any other code is refused.
7. The call is `execute(bytes32,bytes)` to the sender's own address, in single-batch mode (`BadMode`).
8. Structure first, then arguments. Every inner call has no value (`InnerValue`), never targets the account, the sponsor or the registry (`ForbiddenTarget`), and matches the recipe step at its index (`NotInRecipe`). Then every argument condition holds (`ArgumentRefused`).
9. The sender's remaining quota covers `gasLimit × maxFeePerGas` (`InsufficientQuota`). Every sender gets `defaultQuota` unless the owner set a limit for them.

A refusal returns `false` and writes nothing. An approval writes exactly one slot, `spent[sender]`, and emits `Approved`.

Recipe conditions are packed words: an argument can equal the sender or a constant, be at most a value, equal a later step's target or argument, or be an `address[]` that starts with a given token.

## Test

```bash
forge test        # 43 tests
```

`TwoferSponsor.t.sol` has one refusal per reason code. It also checks that `check()` and `willPay` agree, that `willPay` writes only the sender's quota slot, that a body revert after approval still leaves no allowance, and it fuzzes over-approval. `Vault.t.sol` covers the owner-only registry controls against a stand-in registry.

## Deploy and run

The scripts in [`../ops`](../ops) read keys from the repository's `.env`, which git ignores.

```bash
cd ../ops && npm install
npm run deploy                 # all contracts and configuration
SPONSOR_ONLY=1 npm run deploy  # replace the sponsor, keep the executor and delegations
npm run activate -- A          # relayed EIP-7702 delegation to TwoferExecutor
npm run vault -- 1 1.9         # registry gas cap (gwei), then lock PHRS
npm run receipts               # preflight cases, self-paid batch, 0x53 attempt -> docs/receipts/atlantic.json
node public-payer.mjs faucet   # one approve + swap 0x53 paid by the public faucet sponsor
```

## Not done yet

The sponsor's registry vault holds 1.9 PHRS. The node refuses its 0x53 transactions with `TX_SPONSOR_BELOW_WATER_LEVEL`: a payer has to cover a full block of sponsored transactions at its gas-price cap, which at 1 gwei is about 20 PHRS. Once the vault is funded, `npm run receipts` sends the same batch with `TwoferSponsor` as the payer.
