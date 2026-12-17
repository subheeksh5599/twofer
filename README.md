<div align="center">

# TWOFER

### Gasless approve + action in one Pharos transaction, checked on-chain down to each argument.

![Stage](https://img.shields.io/badge/stage-design-f59e0b)
![Network](https://img.shields.io/badge/network-Pharos%20Atlantic%20688689-2563eb)
![Tx type](https://img.shields.io/badge/tx-0x53%20sponsored%20%2B%20EIP--7702-14151a)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

[![Pitch](https://img.shields.io/badge/read-the%20pitch-111827)](docs/PITCH.md)
[![Design](https://img.shields.io/badge/read-the%20design-111827)](docs/DESIGN.md)
[![Verification plan](https://img.shields.io/badge/boundary-verification%20plan-111827)](docs/VERIFICATION.md)
[![Evidence](https://img.shields.io/badge/every%20figure-with%20its%20source-111827)](docs/EVIDENCE.md)

</div>

> **Status: deployed on Pharos Atlantic.** `TwoferSponsor` and `TwoferExecutor` are live, and one approve + swap has gone through as a single `0x53` from a delegated account that paid no gas. Twofer's own sponsor vault is not funded above the registry water level yet, so that transaction was paid by the public faucet sponsor. Everything below is the specification and the build plan. The platform facts it rests on are checked against the Pharos spec and the Atlantic chain, and each one links to its source in [docs/EVIDENCE.md](docs/EVIDENCE.md).

On Pharos, a sponsored transaction (type `0x53`) carries **exactly one call**. So the most common thing a user does in DeFi, approve a token and then swap, deposit or pay with it, costs two sponsored transactions. That means two quota reservations, and an approval left open whenever the second step is declined or fails. Twofer closes that gap. It is a `willPay` sponsor policy for EIP-7702 accounts: it reads the sender's delegated code, decodes the batch the account is about to run, and pays only for batches that match a published recipe, checked argument by argument. The user never holds PHRS, not even to activate.

```
ONE TRANSACTION  =  ONE RESERVATION  =  ZERO ALLOWANCE LEFT BEHIND
```

## Live status

> **Submission proof:** [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md). `make reproduce` re-reads all 25 published transactions without keys.

| Surface | Status | The evidence |
|---|---|---|
| Twofer sponsor contract (`TwoferSponsor`) | **Deployed** | `0xa9ac01b437462b8Dff0B03C4cd70e2DD135Ff9E6`; 13 preflight cases answered on chain ([receipts](docs/receipts/atlantic.json), [contracts](contracts/README.md)) |
| Batch executor (`TwoferExecutor`, ERC-7821) | **Deployed** | `0x47854a7dc22e407387Ca342f97B1734DdAD55c50`; two accounts delegated to it by relayed type-`0x04` transactions |
| Approve + swap as one `0x53`, zero PHRS | **Sent** | Block 34625189, paid by the public faucet sponsor; sender balance unchanged, allowance 0 afterwards ([receipts](docs/receipts/atlantic.json)) |
| Sponsor vault above the water level | **Not funded** | 1.9 PHRS locked at a 1 gwei cap; the node answers `TX_SPONSOR_BELOW_WATER_LEVEL` (about 20 PHRS needed) |
| SDK (`twofer.activate`, `twofer.send`) | **Built** | [`sdk/`](sdk/README.md): activate, recipe builders, preflight against the deployed sponsor, `0x53` send |
| EIP-7702 on Atlantic | **Live on the chain** | Type-`0x04` tx included at block 31872311, account code reads `0xef0100…` ([evidence](docs/EVIDENCE.md#eip-7702-is-live-on-atlantic)) |
| Activating a never-funded account with no PHRS | **Seen on the chain** | One relayer-paid type-`0x04` tx moved a zero-balance account from nonce 0 to 1, balance 0 before and after ([evidence](docs/EVIDENCE.md#a-never-funded-account-activated-with-zero-phrs)) |
| A `0x53` sent from a delegated account | **Sent** | The approve + swap row above: a delegated account's `0x53`, included with status success |
| Standard contracts on Atlantic (Permit2, Multicall3, CREATE2 deployer) | **Live on the chain** | `eth_getCode` reads ([evidence](docs/EVIDENCE.md#standard-contracts-already-on-atlantic)) |
| **Account B control and boundaries (submission proof)** | **On chain** | B's control and 4 boundaries with receipts and budget readings, on ChallengeSponsor with the assigned A/B/C wallets: [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md) |
| Boundary verification receipts | **Run as reads; sponsored run waits on the vault** | Every reason code from `check()` and `willPay` as `eth_call`s from the real sender ([receipts](docs/receipts/atlantic.json)); `make verify-dry` answers all 12 A/B/C cases ([dry run](docs/receipts/verify-dry.json)); `make verify` sends them as `0x53`s once the vault is funded ([plan](docs/VERIFICATION.md)) |
| `willPay` gas on Atlantic | **Measured** | About 100,000 gas for an approved approve + swap check, about 72,000 for a plain account's single call, read with `eth_estimateGas` from the real sender ([gas](docs/receipts/gas.json)) |
| Keyless reproduction | **Passing** | `make reproduce` confirms all 20 published transactions on Atlantic |
| Console ([`dashboard/`](dashboard/README.md)) | **Live** at [twofer-five.vercel.app/dashboard](https://twofer-five.vercel.app/dashboard/) | Connect a wallet, create and activate a Twofer account, and send approve + swap as one `0x53`; manage and fund the sponsor; inspect any transaction ([e2e run](dashboard/e2e/last-run.json)) |

## The 20-second pitch

Every gasless app on Pharos today makes a user send two sponsored transactions to approve a token and use it. The sponsor pays twice, and if the second step is refused, the user is left with an open approval, which is exactly how approval-phishing drains work. Twofer makes it one transaction. The user's account delegates once, through EIP-7702, to a minimal batch executor. From then on, approve + swap is a single `0x53` call to the account itself, and the sponsor's `willPay` decodes the batch before anything runs. It pays only when the batch matches a recipe: the spender must be the next call's target, the approve amount must equal what that call spends, and the output must go back to the sender. One reservation, all or nothing, and no allowance left open. There is no signing server, no bundler, and no change to the app. A relayer pays once to activate and delegate the account, so the user never needs PHRS.

## Table of contents

- [Live status](#live-status)
- [The 20-second pitch](#the-20-second-pitch)
- [What Twofer is NOT](#what-twofer-is-not)
- [The problem I set out to solve](#the-problem-i-set-out-to-solve)
- [What I am building](#what-i-am-building)
- [Architecture](#architecture)
- [One transaction, step by step](#one-transaction-step-by-step)
- [Where each guarantee is enforced](#where-each-guarantee-is-enforced)
- [Who controls what](#who-controls-what)
- [Attack → test](#attack--test)
- [Expected protocol behaviour vs a real discrepancy](#expected-protocol-behaviour-vs-a-real-discrepancy)
- [Build plan](#build-plan)
- [Limitations](#limitations)
- [Security](#security)
- [Documentation](#documentation)
- [License](#license)

## What Twofer is NOT

- **Not a paymaster service.** Production sponsorship elsewhere usually runs a server that checks the request and signs approval. Twofer has no server and no signing key: the decision is the sponsor contract's `willPay`, evaluated by every node.
- **Not account permissions.** On-chain call scoping already exists for smart accounts, limiting what an account may do. Twofer limits what a **sponsor will pay for**, which is a different party with a different budget at risk.
- **Not a new wallet.** The executor is a minimal ERC-7821 batch executor. Twofer pins its codehash so the sponsor knows exactly what code will run.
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
| PHRS the user must hold | Some, once, to activate | None |

The obvious workaround makes it worse. EIP-7702 lets an account run code and call itself, so a sponsor could allowlist "calls to the sender". That pays for anything the account's code does, which is a blank cheque.

## What I am building

1. **`TwoferSponsor`**, a `willPay` policy contract. Plain accounts get a normal single-call allowlist. Delegated accounts get batch checks: pinned executor codehash, ERC-7821 single-batch mode only, every inner call matched against a recipe, every constrained argument checked.
2. **`TwoferExecutor`**, a minimal ERC-7821 batch executor deployed through the standard CREATE2 deployer. It runs only when the account calls itself, so nobody else can drive it.
3. **Recipes**: approve + swap, approve + deposit, and a single `approve(token, Permit2)` for accounts that do not delegate. Written as JSON, compiled into an on-chain rule table. See [docs/RECIPES.md](docs/RECIPES.md).
4. **An SDK**: `twofer.activate()` gets the user's 7702 authorization signed and relayed in one type-`0x04` transaction, `twofer.send(calls)` builds and signs the `0x53`, and a preflight names the exact inner call and argument that would be refused.
5. **A verification harness**, `make verify`: activates the reviewer's fresh accounts, runs every boundary case on Atlantic and prints the fee-attribution and allowance tables. See [docs/VERIFICATION.md](docs/VERIFICATION.md).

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
| Only the real sender's quota is spent | `TwoferSponsor.willPay`: `msg.sender == ctx.sender`, one slot per sender | `test_1_SenderMismatch_CCannotSpendAsQuota` |
| Only known executor code runs | `willPay`: delegation prefix and pinned codehash | `test_7_UnknownExecutor_*` |
| No batch-of-batches, no opData, no delegatecall | `willPay`: exact mode word | `test_8_BadMode_*` |
| Every inner call is in the recipe | `willPay`: recipe step match | `test_11_NotInRecipe_*` |
| No allowance left behind | `willPay`: `approve.amount == next.amountIn` and `approve.spender == next.target` | `test_12_ArgumentRefused_OverApprove`, `test_EndToEnd_ApprovedBatchRevertsAndLeavesNoAllowance` |
| Output goes to the sender | `willPay`: recipient argument equals `ctx.sender` | `test_12_ArgumentRefused_RedirectedOutput` |
| Nobody else can drive the account | `TwoferExecutor.execute`: `msg.sender == address(this)` | `test_StrangerCannotDriveTheAccount` |
| Parallel execution kept | `willPay` writes only the sender's quota slot | `test_WillPayWritesOnlyTheSendersQuotaSlot` |

## Who controls what

| Party | Can | Cannot |
|---|---|---|
| Sponsor owner | Add or retire recipes, pin executor codehashes, set the gas cap, pause, fund the vault | Move user tokens, spend one user's quota for another, change the code at a user's address |
| Activation relayer | Submit the user's signed 7702 authorization, paying its gas | Choose the delegate, act for the user, touch the sponsor |
| User | Send recipe batches, re-delegate or clear delegation at any time | Get a non-recipe batch paid for |

## Attack → test

| The abuse | Expected answer | Test |
|---|---|---|
| Account with no quota claims another sender's identity | Declined, no quota touched | planned |
| A third call smuggled into an approve + swap batch | Declined: not in the recipe | planned |
| Approve to a spender that is not the next call's target | Declined | planned |
| Approve for more than the swap spends | Declined: would leave an allowance | planned |
| Swap output sent to another address | Declined | planned |
| Batch-of-batches or opData mode | Declined: wrong mode word | planned |
| Inner call to the account, the sponsor or the registry | Declined | planned |
| Account delegated to unknown code | Declined: codehash not pinned | planned |
| Inner or outer value, or gas limit above the cap | Declined | planned |
| A stranger calls the user's `execute` directly | Reverts in the executor | planned |

The full list, with the accounts and the evidence each case records, is in [docs/VERIFICATION.md](docs/VERIFICATION.md).

## Expected protocol behaviour vs a real discrepancy

| Observation | Verdict |
|---|---|
| An approved batch whose swap reverts still uses quota and is paid by the sponsor | Expected: approved `willPay` writes survive a body revert |
| The quota drops by `gasLimit × maxFeePerGas` while the vault drops by less | Expected: reservation before execution, settlement after |
| A declined `0x53` that is included charges the sender | Expected protocol rule |
| A declined batch changes any other sender's quota | Discrepancy |
| An allowance is non-zero after any Twofer batch | Discrepancy |

## Build plan

Every step and its status is in [docs/BUILD.md](docs/BUILD.md). All are built except the sponsored run, which waits on funding the sponsor's registry vault.

### Verify it yourself

```bash
make install
make test          # 42 Foundry tests + the SDK tests
make reproduce     # no keys: re-reads every published transaction on Atlantic
make verify-dry    # keys for A, B, C in .env: asks the deployed sponsor about every boundary case, sends nothing
make verify        # sends every case as a 0x53 paid by TwoferSponsor, writes docs/FEE_ATTRIBUTION.md
```

## Limitations

- **The sponsored run is not done yet.** TwoferSponsor's registry vault holds 1.9 PHRS; the node refuses its `0x53`s until it reaches the water level, about 20 PHRS at its 1 gwei cap. The `0x53` from a delegated account that is on chain was paid by the public faucet sponsor, not under Twofer's policy.
- **Recipes, not a language.** Twofer ships three recipes. Each new one is a reviewed addition, not free-form conditions.
- **Gas for decoding.** Checking a batch inside `willPay` costs gas that comes out of the transaction's limit. Batches are capped at 4 inner calls. An approved 2-call check costs about 100,000 gas on Atlantic ([gas](docs/receipts/gas.json)).
- **Reverts still cost the sponsor.** All-or-nothing protects the user's allowance, not the sponsor's gas.
- **A self-deployed sponsor must lock the registry's water level** before it can sponsor anything.

## Security

- No keys are committed. `.env.example` lists the variables with empty values.
- `willPay` reads no block values and makes no external calls, so every node reaches the same decision.
- Report a vulnerability privately to the repository owner through GitHub before opening an issue.

## Documentation

| File | What it holds |
|---|---|
| [docs/PITCH.md](docs/PITCH.md) | The full technical pitch |
| [docs/DESIGN.md](docs/DESIGN.md) | Contracts, decision rule, threat model, platform traps, day-one checks |
| [docs/RECIPES.md](docs/RECIPES.md) | Recipe format and the three shipped recipes |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | Boundary cases, accounts, and what each one records |
| [docs/BUILD.md](docs/BUILD.md) | Build steps with acceptance tests |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | Every figure and platform fact with its source |

## License

MIT. See [LICENSE](LICENSE).
