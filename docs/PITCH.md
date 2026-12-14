# Twofer: the pitch

> **Status: design stage.** No Twofer contract or code exists yet. Every platform fact below is sourced in [EVIDENCE.md](EVIDENCE.md).

## One line

Gasless approve + action in one Pharos transaction, paid for only when the sponsor's own contract has checked every inner call and the arguments that matter, and with no PHRS needed by the user at any point.

## The problem

Pharos sponsored transactions (type `0x53`) let a sponsor contract pay a user's gas while the user stays `msg.sender`. The spec allows one call per transaction: `calls` "MUST contain exactly one element".

DeFi is mostly two-step: approve a token, then swap, deposit or pay with it. Under one call per transaction that is two sponsored transactions, and the gap between them causes three problems:

1. **Two reservations.** Sponsors reserve `gasLimit × maxFeePerGas` up front for each transaction, so the user's quota drains twice as fast.
2. **Leftover approvals.** If the approve is sponsored and the second step is declined or reverts, the approval stays open. Open approvals are how approval-phishing drains wallets.
3. **No safe way to batch.** EIP-7702 lets an account run code and call itself, so it could batch. But a sponsor that allowlists "calls to the sender" pays for anything that code does.

And before any of this, every gasless account has to be activated, which today means receiving some PHRS once.

## Why it cannot be done today

| Approach | What breaks |
|---|---|
| Two sponsored transactions | Two reservations, open approvals |
| Allowlist the sender as a target | A blank cheque for the account's code |
| Permit-style signatures | Only tokens that support them, and still an approval to a third contract |
| A paymaster service that signs approval | A server and a signing key become the trust root; needs a bundler |
| Account-side call permissions | Limit the account, not what the sponsor pays for |

## The mechanism

1. **Activate with zero PHRS.** The user signs one EIP-7702 authorization to `TwoferExecutor`. The app's relayer sends it in a type-`0x04` transaction and pays the gas. The account now exists and delegates to the executor, without ever holding PHRS. This has already been observed on Atlantic: a never-funded account went from nonce 0 to 1 with balance 0.
2. **One transaction per action.** The SDK encodes `[approve, swap]` as an ERC-7821 batch and sends a `0x53` from the user to their own address, naming `TwoferSponsor` as payer.
3. **The sponsor reads the code before it pays.** `willPay` checks that the sender's code is the delegation to the pinned executor, that the call is `execute` in single-batch mode, and that the batch matches a recipe.
4. **Recipes, argument by argument.** For approve + swap: the spender is the router called next, the approve amount equals the swap's `amountIn`, the path starts with the approved token, and the output goes to the sender.
5. **All or nothing.** The executor runs both calls and reverts both if either fails, and it refuses any caller but the account itself.
6. **One slot per sender.** `willPay` writes only the sender's quota slot, so parallel execution is kept.

## Why Pharos makes this possible

| Twofer needs | Why Pharos gives it |
|---|---|
| The sponsor sees the full call before anything runs | `willPay` receives the call's destination, value and data in `ctx.calls` |
| Delegated accounts can be sponsored | "The sender account MUST have empty code or delegation code" |
| Batches cannot be split | One call per `0x53`, so the batch is one unit |
| No signing server | The payer is a contract; every node evaluates the same `willPay` |
| Parallel sponsors | Settlement once per block, plus Twofer's one-slot write |
| Delegation without the user paying | EIP-7702 is live on Atlantic and a relayer can carry the authorization |

## The demo

1. A brand-new account with no PHRS is activated by the relayer. Show: balance 0, nonce 1, code `0xef0100…`.
2. It swaps a token in one sponsored transaction. Show: one `Approved` log, one reservation, allowance 0 afterwards, balance still 0.
3. The same swap done as two plain sponsored transactions, with the second declined. Show: an allowance left open.
4. Refusals, each a real receipt: a smuggled third call, an approve to another spender, an inflated approve, output sent elsewhere, unknown executor code, a stranger calling `execute`.
5. A batch whose swap reverts. Show: the approve rolled back, the sponsor paid, the quota charged, and the fee attributed from receipts and balances.
6. The control account, a plain account with no delegation, sending one allowlisted call. Show: its quota moved only by its own reservation.

## Who pays

| Cost | Paid by |
|---|---|
| Activation (one type-`0x04` per user, about 110,000 gas observed) | The app's relayer, once per user |
| Each sponsored batch | The sponsor's vault, settled per block |
| A declined request that is included | The sender, by protocol rule |

## Scored against the review criteria

| Criterion | Why Twofer scores |
|---|---|
| Practical engineering value | A module every DeFi app on Pharos needs: one gasless transaction for approve + action, no leftover allowance, onboarding with zero PHRS |
| Boundary verification | Ten identity and call-isolation refusals, a reverted batch with three-way fee attribution, a plain-account control, and the allowance comparison |
| Reproducibility | `make verify` with three supplied keys; `make reproduce` with none |

## Limits

- A `0x53` from a delegated account has been included on Atlantic, paid by the public faucet sponsor. The same batch paid by TwoferSponsor waits on its vault reaching the water level.
- Checking the batch costs gas inside `willPay`: about 100,000 for an approved approve + swap, measured on Atlantic. Batches are capped at 4 calls.
- Reverts still cost the sponsor gas; all-or-nothing protects the user, not the sponsor's gas.
- Three recipes, not a general rule language.
- A self-deployed sponsor must lock the registry's water level before it sponsors anything.

## Day-one kill checks

| Check | Kills the project if |
|---|---|
| D1: `0x53` from a delegated account | Atlantic refuses it |
| D3: `willPay` gas for a 2-call recipe | It does not fit under the cap with room for the body |
| D6: vault at the water level | The vault cannot be funded at any workable max gas price |
