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

