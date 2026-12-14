# Evidence

Every figure and platform fact the other documents rely on, with where it was read. Chain reads were taken on 12 December 2026 against `https://atlantic.dplabs-internal.com` (chain id `0xa8231`, 688689), at or below block 34,621,108.

This is the one file that names existing products. They are listed so the claim that Twofer fills a gap can be checked.

## Contents

- [What the 0x53 spec says](#what-the-0x53-spec-says)
- [What the sponsor policy notes say](#what-the-sponsor-policy-notes-say)
- [EIP-7702 is live on Atlantic](#eip-7702-is-live-on-atlantic)
- [A never-funded account activated with zero PHRS](#a-never-funded-account-activated-with-zero-phrs)
- [Standard contracts already on Atlantic](#standard-contracts-already-on-atlantic)
- [Selectors](#selectors)
- [Neighbouring products and the gap each leaves](#neighbouring-products-and-the-gap-each-leaves)
- [Field scan](#field-scan)

## What the 0x53 spec says

Source: [`PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md`](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md)

| Fact | Quote |
|---|---|
| Delegated senders are allowed | "The sender account MUST have empty code or delegation code." |
| One call per transaction | "`calls` MUST contain exactly one element containing the transaction's destination, value, and data" |
| How `willPay` is called | "The call is non-static, uses `sender` as its caller, transfers zero value, and starts at call depth 1." |
| Gas available to `willPay` | "The authorization cap is `min(G, 20,000,000)` … Gas consumed by the authorization call is deducted from the transaction's remaining gas." |
| Approval survives a body revert | "Accepted authorization preserves its writes and logs even if the transaction body later fails." |
| Block settlement | "Debit `charged = min(owed, L_prev, L_final)`" |
| Why settlement is per block | "Block-level vault settlement avoids writing the same `payer` balance after every transaction" |
| Shared quota state still conflicts | "A contract `payer` that updates shared quota state can still introduce execution dependencies." |
| Water level | "The water level is `W = min(M * G * P, 2^256 - 1)`" |
| No authorization list | The sponsored transaction encodes 14 fields; none is an authorization list |

## What the sponsor policy notes say

Source: [`docs/SPONSOR_POLICY_NOTES.md`](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/blob/main/docs/SPONSOR_POLICY_NOTES.md) in the public Pharos sponsored-transaction starter kit.

| Fact | Quote |
|---|---|
| Determinism | "Don't read `block.timestamp`, `block.number`, or `blockhash`, and don't make external calls." |
| Parallel scheduling | "Atlantic schedules transactions in parallel and detects conflicts by contract address and storage slot." |
| Reservation vs settlement | "it reserves `gasLimit * maxFeePerGas`. The registry settles `gasUsed * effectiveGasPrice` afterwards." |

## EIP-7702 is live on Atlantic

| Read | Result |
|---|---|
| `eth_getTransactionByHash 0x5fce28cdd2c1a5da58cf7a134b3d35d12e5389bd97573159ef1784285ca404ef` | `type 0x4`, one authorization |
| Receipt | `status 0x1`, block 31,872,311, `gasUsed` 110,563 |
| `eth_getCode 0x58422D77a897F0372ce441EBF72E79120679A25d` | `0xef0100b1ee3cc528fa525b304562549b7716429a0937d5` (a delegation designator) |

Explorer: [tx](https://atlantic.pharosscan.xyz/tx/0x5fce28cdd2c1a5da58cf7a134b3d35d12e5389bd97573159ef1784285ca404ef). This transaction was sent by a third party's open-source project, not by Twofer.

## A never-funded account activated with zero PHRS

The account above, read at the block before and the block of that transaction:

| Read | Block 31,872,310 | Block 31,872,311 |
|---|---|---|
| `eth_getTransactionCount` | 0 | 1 |
| `eth_getBalance` | 0 | 0 |

The transaction's `from` is the relayer `0x9074d663d93f3f0b29d3c817c17b94b2d8ce7fe8`, so the relayer paid the gas. The account went from not existing to existing with delegation code, and never held PHRS. Still 0 PHRS and nonce 1 on 12 December 2026.

Reproduce:

```bash
RPC=https://atlantic.dplabs-internal.com
A=0x58422D77a897F0372ce441EBF72E79120679A25d
for b in 0x1e65536 0x1e65537; do   # blocks 31,872,310 and 31,872,311
  curl -s $RPC -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getTransactionCount\",\"params\":[\"$A\",\"$b\"]}"
done
```

## Standard contracts already on Atlantic

`eth_getCode` at `latest`:

| Contract | Address | Code size |
|---|---|---|
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | 9,152 bytes |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | 3,808 bytes |
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | 16,035 bytes |
| CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` | 69 bytes |
| CREATE2 deployer (alternate) | `0x914d7Fec6aaC8cd542e72Bca78B30650d45643d7` | 69 bytes |

Not deployed (0 bytes): the reference `Simple7702Account` at `0x4Cd241E8d1510e30b2076397afc7508Ae59C66c9` and a widely used 7702 delegator at `0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B`. There is no standard 7702 executor on Atlantic, which is why Twofer deploys its own through the CREATE2 deployer.

## Selectors

Computed with `ethers.id(signature).slice(0, 10)`:

| Signature | Selector |
|---|---|
| `willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))` | `0x1e0cf379` |
| `execute(bytes32,bytes)` | `0xe9ae5c53` |
| `approve(address,uint256)` | `0x095ea7b3` |
| `deposit(uint256,address)` | `0x6e553f65` |
| `swapExactTokensForTokens(uint256,uint256,address[],address,uint256)` | `0x38ed1739` |

## Neighbouring products and the gap each leaves

| Product | What it does | The gap |
|---|---|---|
| [Coinbase CDP Paymaster](https://docs.cdp.coinbase.com/paymaster/docs/account-abstraction-basics) | Hosted sponsorship with contract allowlists, per-user limits and global caps; its agent docs say to batch approve + action atomically ([batch calls](https://docs.cdp.coinbase.com/coinbase-for-agents/wallet-mcp/references/batch-calls)) | The policy is checked by a hosted service that signs approval |
| [Pimlico ERC-20 paymaster](https://github.com/pimlicolabs/erc20-paymaster) and verifying paymasters | ERC-4337 sponsorship at scale | Server-side policy; no per-argument batch rules; needs a bundler |
| [Zodiac Roles Modifier](https://docs.zodiac.eco/developers/roles) | On-chain checks of every call a Safe role makes, with per-parameter conditions | Scopes what an account may do, not what a sponsor pays for |
| [ZeroDev Call Policy](https://docs.zerodev.app/smart-accounts/permissions/policies/call) | Per-argument conditions and value limits for a smart account's session keys | Account-side, ERC-4337 only |
| [Kora](https://github.com/solana-foundation/solana-dev-skill/blob/main/skills/solana-dev/references/kora.md) (Solana) | A fee relayer that checks every instruction of a transaction against the operator's policy before co-signing | Checks run off-chain in the relayer |
| [Shinami Gas Station](https://docs.shinami.com/api-docs/sui/gas-station/api) (Sui) | Sponsors multi-step transaction blocks, dry-runs before sponsoring | Hosted service with API keys |
| [ERC-7821](https://eips.ethereum.org/EIPS/eip-7821) | The minimal batch executor interface Twofer's executor follows | No sponsorship policy |
| [A documented 7702 batch executor](https://mandate.gitbook.io/mandate-docs/protocol-and-security/eip-7702) | ERC-7821 executor in production | Its docs record a first version "drained via a critical access-control bug"; Twofer's executor accepts only self-calls |

None of them is an on-chain sponsor policy that decodes a batch and checks its arguments before paying, with no signing server.

## Field scan

On 12 December 2026, public repositories created after 1 November 2026 and found by searching for Pharos sponsorship terms were cloned and their Solidity searched, by [`scripts/field-scan.sh`](../scripts/field-scan.sh). Only files that define `function willPay` are counted. Its output, verbatim:

```
repositories found:            77
repositories cloned:           77
willPay contract files:        96
  read the sender's code:      0
  decode a batch:              0
  constrain an approve spender: 0
files mentioning ef0100:       5
```

The five `ef0100` files are client-side checks that a sender's code is empty or a delegation (the spec's validity rule) and bundled client-library code. None of them sponsors a batch.

Public repositories only; private work cannot be seen. The script prints counts, not names, and the search results move as new repositories appear.
