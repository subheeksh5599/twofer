# Twofer design

> **Status: design stage.** Nothing here is deployed. Platform behaviour that has not been observed on Atlantic is marked **day-one check** and listed at the end.

## Contents

- [The parts](#the-parts)
- [The sponsor: TwoferSponsor](#the-sponsor-twofersponsor)
- [The executor: TwoferExecutor](#the-executor-twoferexecutor)
- [Activation with zero PHRS](#activation-with-zero-phrs)
- [The SDK](#the-sdk)
- [Decision rule, in order](#decision-rule-in-order)
- [Reason codes](#reason-codes)
- [Storage and parallel execution](#storage-and-parallel-execution)
- [Threat model](#threat-model)
- [Platform rules that shape the design](#platform-rules-that-shape-the-design)
- [Day-one checks](#day-one-checks)

## The parts

| Part | Kind | Job |
|---|---|---|
| `TwoferSponsor` | Solidity, `willPay(PaymentContext)` payer | Decides, before execution, whether to pay for a `0x53` |
| `TwoferExecutor` | Solidity, ERC-7821 batch executor | The code a user's account delegates to; runs a batch only on a self-call |
| Recipe table | Storage inside `TwoferSponsor` | The batches the sponsor will pay for, compiled from JSON |
| SDK | TypeScript | Activation, batch building, `0x53` signing, preflight, receipt attribution |
| Verification harness | Scripts behind `make verify` | Runs every boundary case on Atlantic and prints the tables |

## The sponsor: TwoferSponsor

Implements the 8-field interface, selector `0x1e0cf379`:

```solidity
struct Call { address to; uint256 value; bytes data; }
struct PaymentContext {
    uint256 chainId; address sender; uint64 nonce; uint64 gasLimit;
    uint256 maxFeePerGas; uint256 effectivePriorityFeePerGas;
    Call[] calls; bytes payerData;
}
function willPay(PaymentContext calldata ctx) external returns (bool);
function check(PaymentContext calldata ctx) external view returns (uint8 reason, uint256 reserveWei);
```

`check` runs the same rule as `willPay` without writing, so a preflight `eth_call` can say exactly why a request would be declined. `willPay` returns `false` rather than reverting, for the same reason.

Two paths, chosen by the sender's code:

- **Empty code: plain account.** The single call must be on the single-call allowlist `(target, selector)`, with value 0. The only approve a plain account can have sponsored is `approve(token, Permit2)`, so later swaps use Permit2 signatures instead of new approvals.
- **Delegation code `0xef0100 ‖ executor`: batch account.** The call must target the sender itself with `execute(bytes32,bytes)` (`0xe9ae5c53`), and the batch must match a recipe.

Any other code (a contract sender) cannot occur: the spec rejects senders whose code is neither empty nor a delegation.

## The executor: TwoferExecutor

A minimal ERC-7821 batch executor with no storage:

```solidity
function execute(bytes32 mode, bytes calldata executionData) external payable {
    require(msg.sender == address(this));            // only the account itself
    require(mode == bytes32(uint256(1) << 248));     // 0x01 00…00: single batch, no opData
    Call[] memory calls = abi.decode(executionData, (Call[]));
    for (uint256 i; i < calls.length; ++i) {
        (bool ok, bytes memory ret) = calls[i].to.call{value: calls[i].value}(calls[i].data);
        if (!ok) assembly { revert(add(ret, 32), mload(ret)) }
    }
}
```

- **Self-call only.** A `0x53` from the user to their own address has `msg.sender == address(this)`. Anyone else calling `execute` on the user's address is refused. A publicly documented 7702 batch executor elsewhere was drained because it lacked exactly this kind of check.
- **No storage.** Nothing collides with storage a previous delegate left behind.
- **Deployed through the standard CREATE2 deployer** at `0x4e59b44847b379578588920cA78FbF26c0B4956C`, which is live on Atlantic. Anyone can recompute the address from the published init code, and the sponsor pins the runtime codehash.

## Activation with zero PHRS

A `0x53` has 14 fields and no authorization list, so delegation always takes a separate EIP-7702 (type `0x04`) transaction. That transaction can be paid by anyone:

1. The user signs an authorization `(chainId = 688689, address = TwoferExecutor, nonce = 0)`. The chain id is set, never 0, so it cannot be replayed on another chain.
2. The app's relayer sends one type-`0x04` transaction carrying it and pays its gas.
3. The account now exists (nonce 1) and runs the executor's code, with no PHRS ever sent to it.

This was observed on Atlantic in a third party's run: a never-funded account went from nonce 0 to 1 with balance 0 before and after ([evidence](EVIDENCE.md#a-never-funded-account-activated-with-zero-phrs)).

The relayer is the app's cost, paid once per user. It should only relay authorizations whose `address` is the pinned executor, and rate-limit per address.

## The SDK

| Call | Does |
|---|---|
| `twofer.activate(account)` | Signs the 7702 authorization and hands it to the relayer; waits until the account's code is the executor delegation |
| `twofer.build(calls, recipe)` | Encodes ERC-7821 `executionData` and the `execute` call to the account itself |
| `twofer.preflight(tx)` | Runs `check` with `eth_call` from the real sender, simulates the batch, returns the reason code and the offending call and argument |
| `twofer.send(calls, recipe)` | Sizes gas, signs the `0x53` with `payer = TwoferSponsor`, broadcasts, waits for the receipt |
| `twofer.explain(txHash)` | Attributes the fee: who paid, what was reserved, the sender's balance change, the allowance after |

The input shape matches the `calls[]` array of the standard wallet batch-call API (`{ to, value, data }`), so app code written for batch calls on other chains carries over.

