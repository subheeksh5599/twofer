# Build plan

> **Status: every step is built except the sponsored run.** It waits on step 8: the sponsor's registry vault holds 1.9 PHRS and the node will not let it pay until it reaches the water level (about 20 PHRS at a 1 gwei cap).

| Step | Ships | Accepted when | Status |
|---|---|---|---|
| 1 | Day-one probe: a `0x53` from a delegated account | Included receipt, sponsor paying, sender's balance unchanged (D1) | **Done.** [`0x8eba5fc3…818486`](https://atlantic.pharosscan.xyz/tx/0x8eba5fc30841b24224ac2e2b9f888080fb1f7eee72bc27ef5f677a7003818486), paid by the public faucet sponsor |
| 2 | `TwoferExecutor` with Foundry tests | A stranger's `execute` call reverts; a self-call runs both calls; a failing call reverts the whole batch | **Done.** `contracts/test/TwoferExecutor.t.sol`, 5 tests |
| 3 | Executor deployed and pinned | The sponsor pins the runtime codehash read from the chain | **Done.** `0x47854a7d…55c50`, codehash pinned by owner transaction. Deployed with a plain create, not through the CREATE2 deployer |
| 4 | `TwoferSponsor` decision rule with Foundry tests | One test per reason code; `check` and `willPay` agree on every case | **Done.** `contracts/test/TwoferSponsor.t.sol`, 33 tests |
| 5 | Recipe words and the three recipes | Each condition has a refusing test | **Done.** Recipes set on chain by the deploy script |
| 6 | Storage test | `willPay` writes exactly one slot, keyed by the sender | **Done.** `test_WillPayWritesOnlyTheSendersQuotaSlot` |
| 7 | Gas table | `willPay` gas for 1 to 4 inner calls on Atlantic (D3) | **Done**, read with `eth_estimateGas` from the real sender: [receipts/gas.json](receipts/gas.json). Not yet from included receipts |
| 8 | Sponsor deployed and vault at the water level | `lockedBalanceOf(sponsor)` at or above the water level, one `0x53` included (D6) | **Blocked.** Deployed; vault holds 1.9 PHRS |
| 9 | Relayed activation | Account delegated to the executor by a relayer-paid type-`0x04` | **Done.** `ops/activate.mjs`; A and B carry the designator |
| 10 | SDK | Preflight names the same reason code as the deployed sponsor | **Done.** `sdk/`, including a live test against the deployed sponsor |
| 11 | `make verify` | A clone with three keys runs every case in [VERIFICATION.md](VERIFICATION.md) and writes the fee-attribution file | **Dry run done** ([receipts/verify-dry.json](receipts/verify-dry.json)); the sponsored run waits on step 8 |
| 12 | `make reproduce` | With no keys, re-reads every published transaction hash and confirms its status | **Done.** 20 of 20 confirmed |
| 13 | Evidence pass | Every hash in the README opens on the explorer; figures re-read on submission day | Submission day |

## Order of risk

1. **D1**, a `0x53` from a delegated account. If Atlantic refuses it, the batch path does not exist and the project stops here.
2. **D3**, decoding gas. If a 2-call recipe is too expensive, batches are capped lower.
3. **D6**, funding the vault to the water level at the chosen max gas price.
