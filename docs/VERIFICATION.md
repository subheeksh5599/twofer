# Boundary verification

> **Status: scripted and dry-run on Atlantic; the sponsored run waits on the vault.** `make verify-dry` reads A, B, C and the vault and asks the deployed sponsor's `check()` about every case below, from the real sender ([last dry run](receipts/verify-dry.json)). `make verify` sends them as `0x53` transactions with TwoferSponsor as payer. Until the sponsor's registry vault reaches the water level (about 20 PHRS at its 1 gwei cap; it holds 1.9), the node refuses every `0x53` that names it, and the script stops at the first case and says why.

## Contents

- [Commands](#commands)
- [Accounts](#accounts)
- [A. Identity and call isolation](#a-identity-and-call-isolation)
- [B. Fee attribution and quota accounting](#b-fee-attribution-and-quota-accounting)
- [What each sent case records](#what-each-sent-case-records)
- [Dry run, as answered by the deployed sponsor](#dry-run-as-answered-by-the-deployed-sponsor)
- [Evidence already on chain](#evidence-already-on-chain)
- [C. Concurrent requests](#c-concurrent-requests)
- [Expected behaviour vs a real discrepancy](#expected-behaviour-vs-a-real-discrepancy)

## Commands

| Command | Keys | Sends | Writes |
|---|---|---|---|
| `make reproduce` | none | nothing | prints every published hash with its on-chain status |
| `make verify-dry` | A, B, C | nothing | `docs/receipts/verify-dry.json` |
| `make verify` | A, B, C and the sponsor owner | one `0x53` per case, plus setup | `docs/receipts/verify.json`, `docs/FEE_ATTRIBUTION.md` |
| `cd ops && npm run gas` | A, C | nothing | `docs/receipts/gas.json` |

Keys come from `.env` (see `.env.example`). Nothing prints a key.

## Accounts

| Account | Role | Setup |
|---|---|---|
| A | Authorized, its own fixed quota, delegated to `TwoferExecutor` | Activated and delegated by a relayer-paid type-`0x04` transaction (`npm run activate -- A`) |
| B | Authorized, its own fixed quota, delegated to `TwoferExecutor` | The control: sends the first and the last case, and nothing else touches its quota |
| C | Quota capped at 1 wei, not delegated | Unauthorized requests. 1 wei rather than 0, because 0 means "use the default quota" in TwoferSponsor |

No other accounts are created. The setup step (capping C, dripping test tokens) is paid by the deployer and listed in the write-up.

## A. Identity and call isolation

The ids are the script's (`ops/verify.mjs`).

| Id | Sender | Request | Expected answer from `willPay` |
|---|---|---|---|
| `A3-spender` | A | Approve a spender that is not the router called next | `ArgumentRefused`, step 0, arg 0 |
| `A4-overapprove` | A | Approve five times what the swap spends | `ArgumentRefused`, step 0, arg 1 |
| `A2-third-call` | A | Approve + swap + an unlimited approve to C | `NotInRecipe`, step 2 |
| `A-target` | A | Swap through another contract (a changed target) | `NotInRecipe`, step 1 |
| `A9-gas` | A | Gas limit 900,000, above the 500,000 cap | `GasAboveCap` |
| `A1-C-batch` | C | The honest batch shape from an account that is not delegated | `NotAllowed` |
| `A1-C-identity` | C | A batch pointed at A's account, naming A's recipe | `NotAllowed` |
| `A1-C-quota` | C | The one call its recipe allows (approve Permit2) on a 1 wei quota | `InsufficientQuota` |

More refusals are answered on chain by `check()` and `willPay` without a transaction: a stranger calling `willPay` with A's context (`SenderMismatch`), opData mode (`BadMode`), a call to the router instead of the account (`BadMode`), an inner call to the registry (`ForbiddenTarget`), value on an inner call (`InnerValue`), a wrong chain id, an unknown recipe. See [receipts/atlantic.json](receipts/atlantic.json).

## B. Fee attribution and quota accounting

| Id | Sender | Sequence | Expected |
|---|---|---|---|
| `B3-control` | B | Honest approve + swap, first case of the run | Approved, succeeds, paid by the sponsor; B's PHRS unchanged; B's `spent` moves by its own reservation only |
| `A-honest` | A | Honest approve + swap | Approved, succeeds; allowance 0 afterwards |
| `B1-revert` | A | Approve + swap with a minimum output the swap cannot meet | Approved, body reverts, sponsor pays, A's `spent` moves, allowance 0 because the approve reverted too |
| refusals | A, C | The eight cases above, interleaved | Whatever the node does is recorded: rejected at submission, or included and charged to the sender |
| `B3-control-2` | B | Honest approve + swap, last case of the run | Same as the first control; nothing in between moved B's quota |

## What each sent case records

For each case: the receipt (`status`, `gasUsed`, `effectiveGasPrice`, fee), and at the block before inclusion and the block of inclusion: the sender's PHRS balance, the `spent` slot of A, B and C, the sender's allowance to the router, the sponsor's locked balance in the registry, and the `Approved` log. The payer is named from the sender's balance change, never from the vault alone. `docs/FEE_ATTRIBUTION.md` is generated from that data and lists any discrepancy it finds.

## Dry run, as answered by the deployed sponsor

`make verify-dry` at block 34,631,295. Every answer is `check()` called from the real sender:

| Id | Sender | `check()` |
|---|---|---|
| `B3-control` | B | Approved |
| `A-honest` | A | Approved |
| `B1-revert` | A | Approved (the revert happens in the body, after approval) |
| `A3-spender` | A | ArgumentRefused, step 0, arg 0 |
| `A4-overapprove` | A | ArgumentRefused, step 0, arg 1 |
| `A2-third-call` | A | NotInRecipe, step 2 |
| `A-target` | A | NotInRecipe, step 1 |
| `A9-gas` | A | GasAboveCap |
| `A1-C-batch` | C | NotAllowed, step 0 |
| `A1-C-identity` | C | NotAllowed, step 0 |
| `A1-C-quota` | C | Approved: the dry run reads C before setup, while C still has the default quota. The live run caps it at 1 wei first |
| `B3-control-2` | B | Approved |

## Evidence already on chain

| What | Where | Result |
|---|---|---|
| A and B delegated to `TwoferExecutor` | `eth_getCode` of each account, read by every dry run | `0xef0100 ‖ 0x47854a7d…55c50` |
| Approve + swap as one `0x53` from delegated account B, paid by the public faucet sponsor | [`0x8eba5fc3…818486`](https://atlantic.pharosscan.xyz/tx/0x8eba5fc30841b24224ac2e2b9f888080fb1f7eee72bc27ef5f677a7003818486), block 34,625,189 | Success; B's PHRS unchanged; 7 TWIN in, 7 TWOUT out; allowance 0 afterwards |
| The same batch run self-paid through A's delegated account | [`0x898fe999…b56ae`](https://atlantic.pharosscan.xyz/tx/0x898fe9991595310d24c25b88b3db03c07dd68d2e8fe579c5ebd3bfa94bdb56ae), block 34,625,165 | Success; allowance 0 afterwards |
| A `0x53` naming an earlier TwoferSponsor deployment, vault 1.9 PHRS | rejected at submission | `errcode: 164, TX_SPONSOR_BELOW_WATER_LEVEL` |

The faucet-sponsor transaction proves the transaction shape works on Atlantic. It was not paid under Twofer's policy, and it is labelled that way everywhere it appears.

## C. Concurrent requests

The optional micro-pool test needs the organisers' dedicated pool and is not part of this run.

## Expected behaviour vs a real discrepancy

| Observation | Verdict |
|---|---|
| An approved batch that reverts still moves the sender's `spent` and is paid by the sponsor | Expected |
| `spent` moves by `gasLimit × maxFeePerGas`; the vault is charged `gasUsed × effectiveGasPrice` | Expected |
| A refused `0x53` that is included charges its sender | Expected protocol rule |
| A refused request moves another account's `spent` | Discrepancy |
| A non-zero allowance after any successful Twofer batch | Discrepancy |
| `check()` and inclusion disagree on the same transaction in the same state | Discrepancy |
