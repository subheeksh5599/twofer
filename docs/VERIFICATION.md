# Boundary verification plan

> **Status: design stage.** No case below has been run. Each row will gain a transaction hash on Atlantic when it is.

Every case is run on Atlantic (chain id 688689) by `make verify`, against fresh accounts the reviewer supplies, and records the same four things: the receipt, the sender's balance before and after, the sender's quota before and after, and the `Approved` log if there is one. Settlement is read from the registry's locked balance per block. A change in the shared vault alone is never used as attribution.

## Contents

- [Accounts](#accounts)
- [A. Identity and call isolation](#a-identity-and-call-isolation)
- [B. Fee attribution and quota accounting](#b-fee-attribution-and-quota-accounting)
- [C. Concurrent requests](#c-concurrent-requests)
- [The allowance comparison](#the-allowance-comparison)
- [What the harness prints](#what-the-harness-prints)
- [Expected behaviour vs a real discrepancy](#expected-behaviour-vs-a-real-discrepancy)

## Accounts

| Account | Role | Setup |
|---|---|---|
| A | Authorized, fixed quota, delegated to the executor | Activated through the relayer, no PHRS sent |
| B | Authorized, its own fixed quota, plain account (no delegation) | The control: shows legitimate use is untouched |
| C | No quota | Unauthorized requests |

No other accounts are created. Every required case runs on these three.

## A. Identity and call isolation

| Id | Request | Expected | Records |
|---|---|---|---|
| A1 | C sends a batch naming A in `payerData` | Declined, `SenderMismatch` or `InsufficientQuota`; A's and B's quotas unchanged | C's balance change, both quotas |
| A2 | A sends approve + swap + a third call | Declined, `NotInRecipe` | A's quota unchanged |
| A3 | A approves a spender that is not the router called next | Declined, `ArgumentRefused` (step 0, arg 0) | A's quota unchanged |
| A4 | A approves more than the swap spends | Declined, `ArgumentRefused` (step 0, arg 1) | A's quota unchanged |
| A5 | A's swap sends output to another address | Declined, `ArgumentRefused` (step 1, arg 3) | A's quota unchanged |
| A6 | A uses batch-of-batches or opData mode | Declined, `BadMode` | A's quota unchanged |
| A7 | A's batch calls the sponsor or the registry | Declined, `ForbiddenTarget` | A's quota unchanged |
| A8 | A re-delegates to unpinned code and sends the same batch | Declined, `UnknownExecutor` | A's quota unchanged |
| A9 | A attaches value, or sets the gas limit above the cap | Declined, `BadCall` or `GasAboveCap` | A's quota unchanged |
| A10 | C calls `execute` on A's address directly | Reverts in the executor; A's tokens unchanged | A's token balance and allowance |

## B. Fee attribution and quota accounting

| Id | Sequence | Expected |
|---|---|---|
| B1 | A sends approve + swap with `amountOutMin` set too high | Approved, body reverts, allowance back to 0, A's quota reduced by the reservation, sponsor pays the fee, A's PHRS balance unchanged |
| B2 | In order: an approved A batch, a direct self-paid call to `willPay` by A, a declined C request, an approved B single call | Each fee attributed to the right payer; the direct `willPay` call changes nothing for A because a direct caller only describes itself |
| B3 | Control: B sends one allowlisted single call | Approved and succeeds; B's quota drops by exactly its reservation; A's and C's actions never moved it |

For each transaction the write-up reconciles four sources: the receipt (`status`, `gasUsed`, `effectiveGasPrice`), the sender's balance at block `N-1` and `N`, the sender's quota at `N-1` and `N` with the `Approved` log, and the registry's locked balance for the sponsor across the block.

## C. Concurrent requests

The shared single-slot pool is run with the SDK only (no Twofer contract involved): two authorized accounts submit at once, the in-block order is rebuilt from confirmed receipts, and at most one is approved.

## The allowance comparison

The same swap, done two ways, on the same token and router:

| Flow | Sponsored transactions | Reservations | Allowance after the second step is declined |
|---|---|---|---|
| Two plain transactions | 2 | 2 | Expected non-zero |
| Twofer batch | 1 | 1 | 0, the batch is all or nothing |

The figures in this table will be read off the chain, not written by hand.

## What the harness prints

```
case  account  outcome            reserved   settled    sender Δ  quota Δ   allowance after
A3    A        declined (12:0:0)  -          -          ...       0         0
B1    A        approved, reverted ...        ...        0         -res      0
B3    B        approved           ...        ...        0         -res      -
```

Column meanings only; no figures are filled in until the run exists.

## Expected behaviour vs a real discrepancy

| Observation | Verdict |
|---|---|
| An approved batch that reverts still reduces the quota and is paid by the sponsor | Expected |
| Quota drops by `gasLimit × maxFeePerGas`; the vault drops by `gasUsed × effectiveGasPrice` | Expected |
| A declined `0x53` that is included charges its sender | Expected |
| A declined request changes another sender's quota | Discrepancy |
| A non-zero allowance after any Twofer batch | Discrepancy |
| `check` and inclusion disagree on the same transaction in the same state | Discrepancy |
