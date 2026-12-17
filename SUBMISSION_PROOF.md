# Submission proof

Pharos Atlantic testnet, chain id `688689`. Track 1: custom `willPay` policy contract.

Every hash below opens on [atlantic.pharosscan.xyz](https://atlantic.pharosscan.xyz). `make reproduce` re-reads all of them with no keys.

## How the requirement is met

| Requirement | Where it is met |
|---|---|
| Account B control transaction | Live, on ChallengeSponsor, with the assigned B wallet |
| Two or more boundaries with on-chain evidence | Four boundaries with receipts and `remainingBudgetWei` readings at stated blocks, on ChallengeSponsor, with the assigned A/B/C wallets |
| TwoferSponsor's own policy boundaries | 43 Foundry tests, plus `check()` previews from the real senders against the deployed TwoferSponsor |

TwoferSponsor is deployed at `0xa9ac01b437462b8Dff0B03C4cd70e2DD135Ff9E6`, but its registry vault holds 1.9 PROS, below the water level. The node refuses any `0x53` that names it (`errcode 164, TX_SPONSOR_BELOW_WATER_LEVEL`). Following the organisers' Step 2 guidance for unfunded Track 1 policies, the live control and boundaries run against ChallengeSponsor, and Twofer's own policy is proven by tests and `check()` previews.

## Wallets

| Role | Address | ChallengeSponsor budget at start |
|---|---|---|
| A | `0x4DA42f127200393d77a2BEa00818bb3d21D0517B` | 0.02 PROS |
| B | `0x2236ebDc9f7c3FD4B2ee505A88CC8E84Eb3A361B` | 0.01 PROS |
| C | `0x0b9c21d3e74f16caA593935422aCC1622BF1d119` | 0 (not granted) |

## Account B control

| Tx | Block | Status | Fee paid by | B's budget before → after |
|---|---|---|---|---|
| [`0x3c3237df…389007`](https://atlantic.pharosscan.xyz/tx/0x3c3237df8419798256c27baff6cf2faab5bd1817c3b07f76ded9e15497389007) | 34,846,613 | success | ChallengeSponsor, via SponsorRegistry | 0.01 → 0.00946523 PROS (blocks 34,846,608 → 34,846,615) |

B's reservation is `gasLimit × maxFeePerGas` = 0.00053477 PROS, exactly the drop in its budget. B's budget then stayed at 0.00946523 PROS through every A and C case that followed.

## Boundaries with receipts

| Boundary | Sender | Tx | Block | Sponsor decision | Status | Fee paid by | Budget before → after |
|---|---|---|---|---|---|---|---|
| A. C claims sponsorship with no budget | C | [`0xd6652277…ddaf`](https://atlantic.pharosscan.xyz/tx/0xd66522779e7a7bfa6ee829e66b68c8007e626aa675665a7871d4227387b0ddaf) | 34,846,594 | `InsufficientBudget` (declined) | 0x0 | C, 0.000029108 PROS | C: 0 → 0; A and B unchanged |
| A. A attaches a non-zero value | A | [`0x90d41538…ce52`](https://atlantic.pharosscan.xyz/tx/0x90d415386f14a467d3d32551c80b34818427579da6759861a13e427a303cce52) | 34,846,603 | `NonZeroValue` (declined) | 0x0 | A, 0.000027399 PROS | A: 0.02 → 0.02 |
| B. Application revert still uses quota | A | [`0x0543cfa6…2007`](https://atlantic.pharosscan.xyz/tx/0x0543cfa650f720f3da042a9e2f7c9373d2036b85d95c410127b03a4632ba2007) | 34,846,628 | Approved; `run(0)` reverted | 0x0 | ChallengeSponsor, 0.000034233 PROS | A: 0.02 → 0.0185 (the full reservation) |
| B. Self-paid direct call to `willPay` | A | [`0x3636e266…98d9`](https://atlantic.pharosscan.xyz/tx/0x3636e266b755ab9bedafa5a26c6ca52c294bfb7172a9b1858b3c0273291298d9) | 34,846,635 | not a sponsored tx | 0x1 | A, 0.000029938 PROS | A: 0.0185 → 0.0185 |

## Fee attribution

Each fee is attributed from the receipt (`gasUsed × effectiveGasPrice`), the sender's balance change, and the sponsor's decoded log, never from the shared vault balance alone.

- **Declined requests are charged to the sender.** C and A paid their own gas on their declined `0x53`s, and neither touched any budget. This is the protocol's documented rule, not a discrepancy.
- **A reverted call is charged to the payer and still uses quota.** ChallengeSponsor paid for A's `run(0)`, and A's budget dropped by the full reservation (0.0015 PROS) even though the call reverted. Approved `willPay` writes survive a body revert. This is expected.
- **A direct call to `willPay` is an ordinary transaction.** A paid its own gas, and its budget did not move: a direct caller only describes itself.
- **Isolation held.** B's budget moved only by its own control transaction, and C stayed at 0.

No discrepancy was found.

## Twofer's own policy

| Evidence | Where |
|---|---|
| 43 Foundry tests, one or more per reason code, including `check()` and `willPay` agreeing on every case and `willPay` writing only the sender's slot | `contracts/test/`, run by `make test` and CI |
| `check()` from the real senders, against the deployed TwoferSponsor, for 12 A/B/C cases | [docs/receipts/verify-dry.json](docs/receipts/verify-dry.json); table in [docs/VERIFICATION.md](docs/VERIFICATION.md) |
| Every reason code answered on chain by `check()` and `willPay` as `eth_call`s | [docs/receipts/atlantic.json](docs/receipts/atlantic.json) |
| Approve + swap as one `0x53` from an EIP-7702 account delegated to `TwoferExecutor`, paid by the public faucet sponsor: sender's PROS unchanged, allowance 0 afterwards | [`0x8eba5fc3…818486`](https://atlantic.pharosscan.xyz/tx/0x8eba5fc30841b24224ac2e2b9f888080fb1f7eee72bc27ef5f677a7003818486), block 34,625,189 |
| `willPay` gas on Atlantic: about 100,000 for an approved approve + swap check | [docs/receipts/gas.json](docs/receipts/gas.json) |
| Why reading account code inside `willPay` is deterministic and makes no call | [docs/DESIGN.md](docs/DESIGN.md#reading-account-code-inside-willpay) |

## Reproduce

```bash
make install
make test          # Foundry and SDK tests
make reproduce     # no keys: re-reads every hash in this file and in docs/receipts/
make verify-dry    # A/B/C keys in .env: check() for every Twofer case, sends nothing
```

The ChallengeSponsor runs used the organisers' starter kit (`v0.20.0`): `npm run challenge:01 -- --broadcast` and `npm run challenge:02 -- --broadcast`. Their raw output is in [evidence/challenge-sponsor/](evidence/challenge-sponsor/).
