# Twofer console

A static console served at `/dashboard/` next to the landing page. It has no backend: the browser reads Pharos Atlantic (`https://atlantic.dplabs-internal.com`, chain id 688689) directly.

| Page | What it does |
|---|---|
| Overview | Live block height and gas price, the transaction types in the last 200 blocks, and which parts are live or not built |
| Check a batch | Builds the exact `0x53` the SDK would sign (ERC-7821 `executionData` inside a self-call to `execute`) and runs the `willPay` decision rule from `docs/DESIGN.md` over it, step by step, with the reason code |
| Accounts | Reads any address's code, nonce and balance and says which `willPay` path it would take; for a delegated account, the delegate's code size and codehash |
| Recipes | The three recipes and the reason codes, with selectors computed in the browser |
| Evidence | Re-reads every claim in `docs/EVIDENCE.md` from the chain and compares it with the record |

The sponsor contract is not deployed, so the two rule steps that read its storage (pause flag, quota) show as not run. The sender's code, the delegate's codehash, the chain id and the gas price used for the reservation are live reads. Token, router and vault addresses in Check a batch are labelled examples: the rule compares them and never calls them.

## Run

```bash
npm install
npm test          # 25 tests: selectors, code paths, every attack preset
npm run dev       # http://localhost:5173/dashboard/
npm run build     # dist/, served under /dashboard/
```

Motion plans and their status are in [plans/](plans/README.md).

## Credits

UI components are adapted from shadcn/ui and the shadcn dashboard template (MIT, see `LICENSE-template`), built on Base UI. Fonts: Inter, Instrument Sans and Geist Mono (SIL Open Font License). Icons: Lucide (ISC). ABI encoding: viem (MIT).
