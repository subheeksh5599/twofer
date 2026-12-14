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

> **Status: design stage.** No Twofer contract is deployed and no Twofer code exists yet. Everything below is the specification and the build plan. The platform facts it rests on are checked against the Pharos spec and the Atlantic chain, and each one links to its source in [docs/EVIDENCE.md](docs/EVIDENCE.md).

On Pharos, a sponsored transaction (type `0x53`) carries **exactly one call**. So the most common thing a user does in DeFi, approve a token and then swap, deposit or pay with it, costs two sponsored transactions. That means two quota reservations, and an approval left open whenever the second step is declined or fails. Twofer closes that gap. It is a `willPay` sponsor policy for EIP-7702 accounts: it reads the sender's delegated code, decodes the batch the account is about to run, and pays only for batches that match a published recipe, checked argument by argument. The user never holds PHRS, not even to activate.

```
ONE TRANSACTION  =  ONE RESERVATION  =  ZERO ALLOWANCE LEFT BEHIND
```

## Live status

| Surface | Status | The evidence |
|---|---|---|
| Twofer sponsor contract (`TwoferSponsor`) | Not built | Specified in [docs/DESIGN.md](docs/DESIGN.md#the-sponsor-twofersponsor) |
| Batch executor (`TwoferExecutor`, ERC-7821) | Not built | Specified in [docs/DESIGN.md](docs/DESIGN.md#the-executor-twoferexecutor) |
| SDK (`twofer.activate`, `twofer.send`) | Not built | Specified in [docs/DESIGN.md](docs/DESIGN.md#the-sdk) |
| EIP-7702 on Atlantic | **Live on the chain** | Type-`0x04` tx included at block 31872311, account code reads `0xef0100…` ([evidence](docs/EVIDENCE.md#eip-7702-is-live-on-atlantic)) |
| Activating a never-funded account with no PHRS | **Seen on the chain** | One relayer-paid type-`0x04` tx moved a zero-balance account from nonce 0 to 1, balance 0 before and after ([evidence](docs/EVIDENCE.md#a-never-funded-account-activated-with-zero-phrs)) |
| A `0x53` sent from a delegated account | Day-one check | The spec allows it: "The sender account MUST have empty code or delegation code" ([evidence](docs/EVIDENCE.md#what-the-0x53-spec-says)) |
| Standard contracts on Atlantic (Permit2, Multicall3, CREATE2 deployer) | **Live on the chain** | `eth_getCode` reads ([evidence](docs/EVIDENCE.md#standard-contracts-already-on-atlantic)) |
| Boundary verification receipts | Not run | Plan in [docs/VERIFICATION.md](docs/VERIFICATION.md) |

