<div align="center">

# TWOFER

### Gasless approve + action in one Pharos transaction, checked on-chain down to each argument.

![Stage](https://img.shields.io/badge/stage-deployed%20on%20testnet-16a34a)
![Network](https://img.shields.io/badge/network-Pharos%20Atlantic%20688689-2563eb)
![Tx type](https://img.shields.io/badge/tx-0x53%20sponsored%20%2B%20EIP--7702-14151a)
[![Tests](https://github.com/subheeksh5599/twofer/actions/workflows/tests.yml/badge.svg)](https://github.com/subheeksh5599/twofer/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Submission proof](https://img.shields.io/badge/submission-proof-111827)](SUBMISSION_PROOF.md)
[![Design](https://img.shields.io/badge/read-the%20design-111827)](docs/DESIGN.md)
[![Verification](https://img.shields.io/badge/boundary-verification-111827)](docs/VERIFICATION.md)
[![Console](https://img.shields.io/badge/live-console-111827)](https://twofer-five.vercel.app/dashboard/)

</div>

> **Status: built and deployed on Pharos Atlantic; not yet paying from its own vault.** The contracts, SDK, activation relayer, console and verification scripts are all built, and the contracts are live. 43 Foundry tests pass in CI. The Account B control and four boundaries are confirmed on chain ([SUBMISSION_PROOF.md](SUBMISSION_PROOF.md)). **One thing is not done:** TwoferSponsor's registry vault holds 1.9 PROS, below the water level of about 20 PROS at its 1 gwei cap, so the node refuses any `0x53` that names it as payer. Until it is funded, its policy is proven by tests and by `check()` answers from the deployed contract, and the live control and boundaries run against the organisers' ChallengeSponsor.

On Pharos, a sponsored transaction (type `0x53`) carries **exactly one call**. So the most common thing a user does in DeFi, approve a token and then swap or deposit it, costs two sponsored transactions. That means two quota reservations, and an approval left open whenever the second step is declined or fails. Twofer closes that gap. It is a `willPay` sponsor policy for EIP-7702 accounts: it reads the sender's delegation, decodes the batch the account is about to run, and pays only for batches that match a published recipe, checked argument by argument. The user never needs PROS, not even to activate.

```
ONE TRANSACTION  =  ONE RESERVATION  =  ZERO ALLOWANCE LEFT BEHIND
```

## Live status

`make reproduce` re-reads all 25 published transactions on Atlantic without keys.

| Part | Status | Evidence |
|---|---|---|
| `TwoferSponsor` (the `willPay` policy) | **Deployed** | `0xa9ac01b437462b8Dff0B03C4cd70e2DD135Ff9E6`; every reason code answered on chain by `check()` and `willPay` ([receipts](docs/receipts/atlantic.json), [contracts](contracts/README.md)) |
| `TwoferExecutor` (ERC-7821 batch executor) | **Deployed** | `0x47854a7dc22e407387Ca342f97B1734DdAD55c50`; codehash pinned in the sponsor |
| Relayed EIP-7702 activation | **Working** | Accounts A and B delegated to the executor by relayer-paid type-`0x04` transactions |
| Approve + swap as one `0x53` from a delegated account | **On chain** | [`0x8eba5fc3…818486`](https://atlantic.pharosscan.xyz/tx/0x8eba5fc30841b24224ac2e2b9f888080fb1f7eee72bc27ef5f677a7003818486), block 34,625,189: sender's PROS unchanged, allowance 0 afterwards. **Paid by the public faucet sponsor**, not by TwoferSponsor |
| Account B control and four boundaries | **On chain** | Against ChallengeSponsor with the assigned A/B/C wallets, with receipts and budget readings ([SUBMISSION_PROOF.md](SUBMISSION_PROOF.md)) |
| Twofer's boundary cases | **Answered by the deployed sponsor** | `make verify-dry` asks `check()` from the real sender for 12 A/B/C cases ([dry run](docs/receipts/verify-dry.json)) |
| Tests | **Passing in CI** | 43 Foundry tests and the SDK tests, plus keyless `reproduce`, on every push |
| SDK | **Built** | [`sdk/`](sdk/README.md): activate, recipe builders, preflight against the deployed sponsor, `0x53` signing and sending |
| Console | **Live** at [twofer-five.vercel.app/dashboard](https://twofer-five.vercel.app/dashboard/) | Connect a wallet, activate a Twofer account, send approve + swap as one `0x53`, manage the sponsor, inspect any transaction ([e2e run](dashboard/e2e/last-run.json)) |
| `willPay` gas on Atlantic | **Measured** | About 100,000 gas for an approved approve + swap check, about 72,000 for a plain account's single call ([gas](docs/receipts/gas.json)) |
| TwoferSponsor paying a `0x53` itself | **Not done** | Vault 1.9 PROS, needs about 20. `make verify` sends every case with TwoferSponsor as payer the moment it is funded |

## The 20-second pitch

Every gasless app on Pharos today makes a user send two sponsored transactions to approve a token and use it. The sponsor pays twice, and if the second step is refused, the user is left with an open approval, which is exactly how approval-phishing drains work. Twofer makes it one transaction. The user's account delegates once, through EIP-7702, to a minimal batch executor. From then on, approve + swap is a single `0x53` call to the account itself, and the sponsor's `willPay` decodes the batch before anything runs. It pays only when the batch matches a recipe: the spender must be the next call's target, the approve amount must equal what that call spends, and the output must go back to the sender. One reservation, all or nothing, and no allowance left open. There is no signing server and no bundler. A relayer pays once to activate and delegate the account, so the user never needs PROS.

## Table of contents

- [Live status](#live-status)
- [The 20-second pitch](#the-20-second-pitch)
- [What Twofer is NOT](#what-twofer-is-not)
- [The problem I set out to solve](#the-problem-i-set-out-to-solve)
- [What is built](#what-is-built)
- [Architecture](#architecture)
- [One transaction, step by step](#one-transaction-step-by-step)
- [Where each guarantee is enforced](#where-each-guarantee-is-enforced)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Expected protocol behaviour vs a real discrepancy](#expected-protocol-behaviour-vs-a-real-discrepancy)
- [Verify it yourself](#verify-it-yourself)
- [Limitations](#limitations)
- [Security](#security)
- [Documentation](#documentation)
- [License](#license)

## What Twofer is NOT

- **Not a paymaster service.** Sponsorship elsewhere usually runs a server that checks the request and signs approval. Twofer has no server and no signing key: the decision is the sponsor contract's `willPay`, evaluated by every node.
- **Not account permissions.** On-chain call scoping already exists for smart accounts, limiting what an account may do. Twofer limits what a **sponsor will pay for**, which is a different party with a different budget at risk.
- **Not a new wallet.** The executor is a minimal ERC-7821 batch executor with no storage. Twofer pins its codehash so the sponsor knows exactly what code will run.
- **Not batching for its own sake.** Twofer refuses any batch that is not a published recipe. An arbitrary multicall is declined.
- **Not a fix for reverts.** If the swap reverts, the approve reverts with it, but the sponsor still pays the gas. That is the protocol's rule, and Twofer reports it rather than hiding it.

## The problem I set out to solve

The Pharos `0x53` spec says `calls` "MUST contain exactly one element". A plain account can therefore only sponsor one call per transaction, and a two-step DeFi action becomes two sponsored transactions:

| | Two sponsored transactions | Twofer |
|---|---|---|
| Quota reservations | 2 | 1 |
| Approve sponsored, second step declined | Approval stays open | Impossible: one transaction, all or nothing |
| Second step reverts | Approval stays open | The approve rolls back with it |
| Approval to an arbitrary spender | Sponsor pays for it | Declined before anything runs |
| PROS the user must hold | Some, once, to activate | None |

The obvious workaround makes it worse. EIP-7702 lets an account run code and call itself, so a sponsor could allowlist "calls to the sender". That pays for anything the account's code does, which is a blank cheque.

## What is built

1. **`TwoferSponsor`** ([source](contracts/src/TwoferSponsor.sol)), the `willPay` policy. Plain accounts get one recipe step. Delegated accounts get batch checks: pinned executor codehash, ERC-7821 single-batch mode only, every inner call matched against a recipe, every constrained argument checked. Owner functions set recipes, quotas, the gas cap and the pause flag, and run the registry vault (cap, fund, exit, claim).
2. **`TwoferExecutor`** ([source](contracts/src/TwoferExecutor.sol)), a minimal ERC-7821 batch executor with no storage. It runs only when the account calls itself, so nobody else can drive it.
3. **Three recipes**, set on chain by the deploy script: approve + swap, approve + deposit, and a single `approve(token, Permit2)` for accounts that do not delegate. See [docs/RECIPES.md](docs/RECIPES.md).
4. **An SDK** ([`sdk/`](sdk/README.md)): `createTwofer({ sponsor, executor })` gives `isActivated`, `activate` (the user signs a 7702 authorization, a relayer sends it), `preflight` (the sponsor's `check()` from the real sender, naming the refused step and argument), `send` and `quota`, plus recipe builders and `0x53` signing.
5. **A console** ([`dashboard/`](dashboard/README.md)), live at [twofer-five.vercel.app/dashboard](https://twofer-five.vercel.app/dashboard/).
6. **Ops and verification scripts** ([`ops/`](ops/)): deploy, activate, vault, `make verify`, `make verify-dry`, `make reproduce`, and the gas reading.

## Architecture

```mermaid
flowchart TB
  subgraph U[User device]
    direction LR
    W[Wallet key<br/>signs authorization and 0x53]
    S[Twofer SDK<br/>builds batch, preflight]
  end
  subgraph R[App relayer]
    direction LR
    RL[Activation relayer<br/>pays one type-0x04 tx]
  end
  subgraph P[Pharos Atlantic]
    direction LR
    SP[TwoferSponsor<br/>willPay: codehash, mode, recipe]
    EX[TwoferExecutor<br/>ERC-7821, self-call only]
    T[Token and app contracts<br/>approve, swap, deposit]
    REG[SponsorRegistry<br/>vault, block settlement]
  end
  S -->|signed 7702 authorization| RL
  RL -->|type 0x04: activate + delegate| EX
  S -->|0x53 tx: to = own account| SP
  SP -->|approved| EX
  EX -->|inner calls, msg.sender = user| T
  SP -.->|fee recorded| REG
```

Two things cross the boundary from the user: a 7702 authorization, once, and signed `0x53` transactions after that. The relayer only ever carries the authorization. It can set the delegation the user signed and nothing else.

## One transaction, step by step

1. The SDK encodes `[approve(router, 100), router.swap(100, minOut, path, user)]` as ERC-7821 `executionData`, and wraps it in `execute(mode = 0x01…, executionData)` addressed to the user's own account.
2. It names the recipe in `payerData` and signs a `0x53` with `payer = TwoferSponsor`.
3. The node calls `TwoferSponsor.willPay(ctx)` as the sender. The sponsor:
   - checks `msg.sender == ctx.sender`, value 0, gas limit under the cap;
   - reads the sender's code, requires `0xef0100 ‖ executor` with the pinned codehash;
   - requires the call to target the sender itself, with the `execute` selector and single-batch mode;
   - decodes the inner calls and matches them to the recipe, argument by argument;
   - reserves `gasLimit × maxFeePerGas` from the sender's own quota slot and returns `true`.
4. The body runs. The executor checks `msg.sender == address(this)` and makes both calls with the user as `msg.sender`. If either reverts, both revert.
5. The registry settles the real fee, `gasUsed × effectiveGasPrice`, from the sponsor's vault at the end of the block.

## Where each guarantee is enforced

| Guarantee | Where | Test |
|---|---|---|
| Only the real sender's quota is spent | `willPay`: `msg.sender == ctx.sender`, one slot per sender | `test_1_SenderMismatch_CCannotSpendAsQuota` |
| Only known executor code runs | `willPay`: delegation prefix and pinned codehash | `test_7_UnknownExecutor_*` |
| No batch-of-batches, no opData | `willPay`: exact mode word | `test_8_BadMode_*` |
| Every inner call is in the recipe | `willPay`: recipe step match | `test_11_NotInRecipe_*` |
| No allowance left behind | `willPay`: approve amount equals what the next step spends, spender equals its target | `test_12_ArgumentRefused_OverApprove`, `test_EndToEnd_ApprovedBatchRevertsAndLeavesNoAllowance` |
| Output goes to the sender | `willPay`: recipient argument equals `ctx.sender` | `test_12_ArgumentRefused_RedirectedOutput` |
| Nobody else can drive the account | `TwoferExecutor.execute`: `msg.sender == address(this)` | `test_StrangerCannotDriveTheAccount` |
| Parallel execution kept | `willPay` writes only the sender's quota slot | `test_WillPayWritesOnlyTheSendersQuotaSlot` |
| `check()` and `willPay` never disagree | One shared decision function | `test_CheckAndWillPayAgreeOnEveryCase` |

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| Sponsor owner | Add or retire recipes, pin executor codehashes, set quotas and the gas cap, pause, fund and exit the vault | Move user tokens, spend one user's quota for another, change the code at a user's address |
| Activation relayer | Submit the user's signed 7702 authorization, paying its gas | Choose the delegate, act for the user, touch the sponsor |
| User | Send recipe batches, re-delegate or clear delegation at any time | Get a non-recipe batch paid for |

## Attack → test

"On chain" means the deployed TwoferSponsor's `check()` answered it from the real sender; the case ids are in [docs/VERIFICATION.md](docs/VERIFICATION.md).

| The abuse | Answer | Foundry test | On chain |
|---|---|---|---|
| Another account spends A's quota | `SenderMismatch` | `test_1_SenderMismatch_CCannotSpendAsQuota` | [receipts](docs/receipts/atlantic.json) |
| An account with no quota left | `InsufficientQuota` | `test_13_InsufficientQuota_C` | `A1-C-quota` |
| A third call smuggled into approve + swap | `NotInRecipe` | `test_11_NotInRecipe_ThirdCall` | `A2-third-call` |
| Approve to a spender that is not the next call's target | `ArgumentRefused` | `test_12_ArgumentRefused_WrongSpender` | `A3-spender` |
| Approve more than the swap spends | `ArgumentRefused` | `test_12_ArgumentRefused_OverApprove` | `A4-overapprove` |
| Swap output sent to another address | `ArgumentRefused` | `test_12_ArgumentRefused_RedirectedOutput` | [receipts](docs/receipts/atlantic.json) |
| Swap through a different contract | `NotInRecipe` | `test_11_NotInRecipe_WrongTarget` | `A-target` |
| Batch-of-batches or opData mode | `BadMode` | `test_8_BadMode_OpData` | [receipts](docs/receipts/atlantic.json) |
| Inner call to the sponsor or the registry | `ForbiddenTarget` | `test_10_ForbiddenTarget_*` | [receipts](docs/receipts/atlantic.json) |
| Account delegated to unknown code | `UnknownExecutor` | `test_7_UnknownExecutor_Redelegated` | |
| Value on an inner call | `InnerValue` | `test_9_InnerValue` | [receipts](docs/receipts/atlantic.json) |
| Gas limit above the cap | `GasAboveCap` | `test_5_GasAboveCap` | `A9-gas` |
| A stranger calls the user's `execute` directly | Reverts in the executor | `test_StrangerCannotDriveTheAccount` | |

## Expected protocol behaviour vs a real discrepancy

| Observation | Verdict |
|---|---|
| An approved batch whose swap reverts still uses quota and is paid by the sponsor | Expected: approved `willPay` writes survive a body revert |
| The quota drops by `gasLimit × maxFeePerGas` while the vault drops by less | Expected: reservation before execution, settlement after |
| A declined `0x53` that is included charges the sender | Expected protocol rule (seen on chain in [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md)) |
| A declined batch changes any other sender's quota | Discrepancy |
| An allowance is non-zero after any Twofer batch | Discrepancy |

## Verify it yourself

```bash
make install
make test          # 43 Foundry tests + the SDK tests
make reproduce     # no keys: re-reads all 25 published transactions on Atlantic
make verify-dry    # keys for A, B, C in .env: asks the deployed sponsor about every boundary case, sends nothing
make verify        # sends every case as a 0x53 paid by TwoferSponsor (needs the vault funded), writes docs/FEE_ATTRIBUTION.md
```

Copy `.env.example` to `.env` first; it lists every variable the scripts read.

## Limitations

- **TwoferSponsor has not paid a transaction yet.** Its registry vault holds 1.9 PROS; the node refuses its `0x53`s until it reaches the water level, about 20 PROS at its 1 gwei cap. The `0x53` from a delegated account on chain was paid by the public faucet sponsor, not under Twofer's policy.
- **The executor is not at a deterministic address.** It was deployed with a plain create, not through the CREATE2 deployer. The sponsor pins its codehash, which is what the policy relies on.
- **Recipes, not a language.** Twofer ships three recipes. Each new one is a reviewed owner transaction, not free-form conditions.
- **Gas for decoding.** Checking a batch inside `willPay` costs gas that comes out of the transaction's limit. Batches are capped at 4 inner calls. An approved 2-call check costs about 100,000 gas on Atlantic ([gas](docs/receipts/gas.json)).
- **Reverts still cost the sponsor.** All-or-nothing protects the user's allowance, not the sponsor's gas.
- **No concurrency run.** The optional concurrency test needs a dedicated race pool that has not been published.

## Security

- No keys are committed. `.env.example` lists the variables with empty values.
- `willPay` reads no block values and makes no calls. It reads two accounts' code (the sender's delegation and the executor's codehash), which is deterministic state; why that is safe is in [docs/DESIGN.md](docs/DESIGN.md#reading-account-code-inside-willpay).
- Report a vulnerability privately to the repository owner through GitHub before opening an issue.

## Documentation

| File | What it holds |
|---|---|
| [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md) | Account B control, boundaries with receipts, fee attribution |
| [docs/DESIGN.md](docs/DESIGN.md) | Contracts, decision rule, reading account code in `willPay`, threat model |
| [docs/RECIPES.md](docs/RECIPES.md) | Recipe format and the three shipped recipes |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | Boundary cases, accounts, dry-run answers |
| [docs/BUILD.md](docs/BUILD.md) | Every build step and its status |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every platform fact with its source |
| [docs/PITCH.md](docs/PITCH.md) | The full technical pitch |
| [contracts/README.md](contracts/README.md), [sdk/README.md](sdk/README.md), [dashboard/README.md](dashboard/README.md) | Per-package usage |

## License

MIT. See [LICENSE](LICENSE).
