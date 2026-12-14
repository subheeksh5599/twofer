# Twofer console

A static console served at `/dashboard/` next to the landing page. It has no backend: the browser reads Pharos Atlantic (`https://atlantic.dplabs-internal.com`, chain id 688689) directly.

| Page | What it does |
|---|---|
| Try Twofer | Connect your wallet, create a Twofer account, activate it with EIP-7702, drip test tokens, then send approve + swap or approve + deposit as one `0x53`. Each batch is checked against the deployed sponsor before it is signed; attacks are refused and never signed. |
| Overview | Live block height and gas price, transaction types in the last 200 blocks, and what is live or not done |
| Check a batch | Build any batch by hand, including attacks, and see the decision rule step by step next to the deployed contract's answer |
| Inspect a tx | Paste a hash: who paid, the sender's PHRS change in that block, and TwoferSponsor's decision replayed at the block before |
| Sponsor | Vault health against the water level, runway, recipes on chain, executor pin, quotas, sponsored transactions with CSV/JSON export, and the owner's change history |
| Manage | Fund the vault (anyone), and the owner's settings: pause, default and per-sender quota, gas cap, recipes, registry cap, exit and claim. Every change is simulated with `eth_call` before the wallet signs it. |
| Accounts | Any address's code, nonce, balance and the `willPay` path it would take |
| Recipes | The three recipes and the reason codes |
| Evidence | Re-reads every recorded claim, including Twofer's own transactions, from the chain |

Your browser wallet pays for ordinary transactions: the activation gas, faucet drips, vault funding and owner settings. Browser wallets cannot yet sign a 7702 delegation to third-party code or a Pharos `0x53` envelope, so the Twofer account's signer is kept in the browser (localStorage, exportable). The swap itself costs that account nothing.

There is no backend. Reads go straight to the Atlantic RPC; writes go through your wallet or the Twofer account's signer.

## Run

```bash
npm install
npm test          # 34 tests: rule, attack presets, vault health, totals, CSV
PLAYWRIGHT_DIR=/path/to/node_modules node e2e/flow.mjs http://localhost:8817   # real wallet flow on Atlantic
npm run dev       # http://localhost:5173/dashboard/
npm run build     # dist/, served under /dashboard/
```

Motion plans and their status are in [plans/](plans/README.md).

## Credits

UI components are adapted from shadcn/ui and the shadcn dashboard template (MIT, see `LICENSE-template`), built on Base UI. Fonts: Inter, Instrument Sans and Geist Mono (SIL Open Font License). Icons: Lucide (ISC). ABI encoding: viem (MIT).

## End-to-end run

`e2e/flow.mjs` drives the built console in Chromium with a wallet injected into the page; the key stays in node. `e2e/last-run.json` is the latest run:

1. Connect the wallet and create a Twofer account.
2. Fund the activation gas from the wallet, then activate (type `0x04` sent by the account).
3. Drip 100 TWIN from the faucet.
4. Pick "Approve 10× the amount": the deployed sponsor answers `12 ArgumentRefused` at inner call 0, argument 1, and the send button stays disabled.
5. Send the honest batch with TwoferSponsor as payer: the node answers `TX_SPONSOR_BELOW_WATER_LEVEL` (vault not funded enough yet).
6. Send it with the public faucet sponsor as payer: confirmed, the account's PHRS change is 0 and no allowance is left.
7. Lock 0.001 PHRS for TwoferSponsor from the Manage page; owner-only actions stay disabled for this wallet.
8. Inspect the sponsored transaction.
