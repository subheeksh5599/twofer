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

