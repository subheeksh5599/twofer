# Submission Boundary & Fee Attribution Proof

- **Environment**: Pharos Atlantic Testnet (Chain ID `688689`)
- **Secret Scan**: Passed configured-key and assignment checks
- **Attribution Method**: Per-transaction `0x53` envelope, `receipt.gasUsed * effectiveGasPrice`, sender balance delta, and decoded Payer policy logs (independent of shared Vault balance noise).

## Confirmed On-Chain Transactions

| Step / Boundary | Type | Receipt Status | Sender | Actual Gas Fee | Fee Bearer | Explorer Link |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `01-identity-and-call-isolation/cSpoofAttempt` | `0x53` | REVERTED (0x0) | `0x0b9c21d3...` | `0.000029108 PROS` | Sender (0x0b9c21d3e74f16caA593935422aCC1622BF1d119) | [0xd66522779e...](https://atlantic.pharosscan.xyz/tx/0xd66522779e7a7bfa6ee829e66b68c8007e626aa675665a7871d4227387b0ddaf) |
| `01-identity-and-call-isolation/aTamperAttempt` | `0x53` | REVERTED (0x0) | `0x4DA42f12...` | `0.000027399 PROS` | Sender (0x4DA42f127200393d77a2BEa00818bb3d21D0517B) | [0x90d415386f...](https://atlantic.pharosscan.xyz/tx/0x90d415386f14a467d3d32551c80b34818427579da6759861a13e427a303cce52) |
| `01-identity-and-call-isolation/bControlAttempt` | `0x53` | SUCCESS (0x1) | `0x2236ebDc...` | `0.000034266 PROS` | Payer (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) via SponsorRegistry | [0x3c3237df84...](https://atlantic.pharosscan.xyz/tx/0x3c3237df8419798256c27baff6cf2faab5bd1817c3b07f76ded9e15497389007) |
| `02-revert-and-ledger-forensics/aRevertStep` | `0x53` | REVERTED (0x0) | `0x4DA42f12...` | `0.000034233 PROS` | Payer (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) via SponsorRegistry | [0x0543cfa650...](https://atlantic.pharosscan.xyz/tx/0x0543cfa650f720f3da042a9e2f7c9373d2036b85d95c410127b03a4632ba2007) |
| `02-revert-and-ledger-forensics/aDirectWillPayStep` | `0x2` | SUCCESS (0x1) | `0x4DA42f12...` | `0.000029938 PROS` | Sender (0x4DA42f127200393d77a2BEa00818bb3d21D0517B) | [0x3636e266b7...](https://atlantic.pharosscan.xyz/tx/0x3636e266b755ab9bedafa5a26c6ca52c294bfb7172a9b1858b3c0273291298d9) |

## Reproduction Commands

```bash
cp .env.example .env   # Reviewer populates held-back A / B / C test keys
npm ci
./lab preflight
npm run challenge:01 -- --broadcast
npm run challenge:02 -- --broadcast
```
