# Build plan

> **Status: design stage.** No step is done yet. Step 1 decides whether the rest is worth building.

| Step | Ships | Accepted when |
|---|---|---|
| 1 | Day-one probe: delegate a throwaway account, send one `0x53` from it through a public sponsor | Included receipt with sponsor paying and the sender's balance unchanged (D1) |
| 2 | `TwoferExecutor` with Foundry tests | A stranger's `execute` call reverts; a self-call runs both calls; a failing call reverts the whole batch |
| 3 | Deterministic deploy of the executor through the CREATE2 deployer | Address and runtime codehash recomputed from the repo match the chain |
| 4 | `TwoferSponsor` decision rule with Foundry tests | One test per reason code, each refusing exactly one broken batch; `check` and `willPay` agree on every case |
| 5 | Recipe compiler and the three recipes | Compiled rule words round-trip; each condition has a refusing test |
| 6 | Storage test | `willPay` writes exactly one slot, keyed by the sender |
| 7 | Gas table | `willPay` gas measured for 1 to 4 inner calls on Atlantic receipts (D3) |
| 8 | Sponsor deployed and vault locked | `lockedBalanceOf(sponsor)` at or above the water level, one test `0x53` included (D6) |
| 9 | Activation relayer and `twofer.activate` | A never-funded account reaches nonce 1 with balance 0 and the executor delegation (D4) |
| 10 | SDK: `build`, `preflight`, `send`, `explain` | Preflight names the same reason code as inclusion for every case in the verification plan |
| 11 | `make verify` | A fresh clone with three supplied keys runs every case in [VERIFICATION.md](VERIFICATION.md) and prints the tables |
| 12 | `make reproduce` | With no keys, re-reads every published transaction hash and confirms status, logs and balances |
| 13 | Evidence pass | Every hash in the README opens on the explorer; figures re-read the day of submission |

## Order of risk

1. **D1**, a `0x53` from a delegated account. If Atlantic refuses it, the batch path does not exist and the project stops here.
2. **D3**, decoding gas. If a 2-call recipe is too expensive, batches are capped lower.
3. **D6**, funding the vault to the water level at the chosen max gas price.
