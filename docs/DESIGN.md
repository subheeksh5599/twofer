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

## Decision rule, in order

Every check returns a reason code on failure. The order is fixed so the code is deterministic.

1. `msg.sender == ctx.sender`, else `SenderMismatch`.
2. `ctx.chainId == 688689`, else `WrongChain`.
3. Not paused, else `Paused`.
4. `ctx.calls.length == 1`, `ctx.calls[0].value == 0`, else `BadCall`.
5. `ctx.gasLimit <= maxGasPerTx`, else `GasAboveCap`.
6. Read `ctx.sender.code`:
   - empty: `(to, selector)` on the single-call allowlist, else `NotAllowed`; go to 9.
   - 23 bytes starting `0xef0100`: the executor address must be pinned and its `codehash` must match, else `UnknownExecutor`.
7. `calls[0].to == ctx.sender`, selector `0xe9ae5c53`, mode word exactly `0x01` followed by 31 zero bytes, else `BadMode`.
8. Decode the inner calls. `1 <= n <= 4`. Recipe id from `payerData`. For each inner call `i`:
   - `value == 0`, else `InnerValue`;
   - `to` is not the sender, this sponsor or the `SponsorRegistry`, else `ForbiddenTarget`;
   - `(to, selector)` equals recipe step `i`, else `NotInRecipe`;
   - every argument condition of step `i` holds, else `ArgumentRefused` with the step and argument index.
   Extra or missing steps: `NotInRecipe`.
9. `reserve = gasLimit × maxFeePerGas`. The sender's quota must cover it, else `InsufficientQuota`.
10. Write the sender's quota, emit `Approved(sender, nonce, recipeId, reserve, remaining, policyHash)`, return `true`.

## Reason codes

| Code | Name | Meaning |
|---|---|---|
| 0 | `Approved` | Paid |
| 1 | `SenderMismatch` | Caller is not the sender the context describes |
| 2 | `WrongChain` | Context is for another chain |
| 3 | `Paused` | Sponsor paused by the owner |
| 4 | `BadCall` | Not one call, or value attached |
| 5 | `GasAboveCap` | Gas limit above the per-transaction cap |
| 6 | `NotAllowed` | Plain account calling something off the single-call allowlist |
| 7 | `UnknownExecutor` | Delegated to code that is not pinned |
| 8 | `BadMode` | Not a self-call to `execute` in single-batch mode |
| 9 | `InnerValue` | An inner call carries value |
| 10 | `ForbiddenTarget` | An inner call targets the account, the sponsor or the registry |
| 11 | `NotInRecipe` | Inner calls do not match the named recipe |
| 12 | `ArgumentRefused` | An argument breaks a recipe condition |
| 13 | `InsufficientQuota` | Sender's quota cannot cover the reservation |

## Storage and parallel execution

Atlantic schedules transactions in parallel and detects conflicts by contract and storage slot. Any slot `willPay` writes joins the transaction's write set.

| Slot | Written by `willPay`? | Shared between senders? |
|---|---|---|
| `quota[sender]` | Yes | No |
| Recipe table, pinned codehashes, allowlist, cap, pause flag | No (owner transactions only) | Read only |

`willPay` writes one slot, owned by the sender. Two different senders' Twofer transactions never write the same slot. The registry settles the sponsor's vault once per block, so the vault is not a per-transaction shared write either.

### Reading account code inside `willPay`

The Pharos sponsor guidance asks that `willPay` be deterministic and make no external calls. Twofer reads two other accounts, and it does so without a call:

| Read | Opcode | Why it is needed |
|---|---|---|
| `ctx.sender.code` | `EXTCODESIZE` + `EXTCODECOPY` | Picks the path: empty code is a plain account; a 23-byte `0xef0100 ‖ delegate` designator is a 7702 account |
| `delegate.codehash` | `EXTCODEHASH` | Pins the code a batch will run under, so a re-delegation to other code is refused |

Why this stays inside the rules:

- **No call.** These opcodes read account state and transfer no control: there is no `CALL`, `STATICCALL` or `DELEGATECALL` in `willPay`, so no third-party code runs during the decision. The deployed bytecode does hold 5 `CALL` and 2 `STATICCALL` opcodes; every one sits in an owner-only vault function (`setVaultMaxGasPrice`, `fundVault`, `requestVaultExit`, `claimVaultExit`), none reachable from `willPay` or `check`. It holds no `TIMESTAMP`, `NUMBER` or `BLOCKHASH`.
- **Deterministic.** Code is part of state. For a given pre-state every node reads the same bytes and reaches the same answer. No block values are read.
- **Read set, not write set.** Both reads only join the transaction's read set. The sender's code changes only through the sender's own type-`0x04` transaction, which is already ordered with the sender's `0x53`s by nonce. The executor has no storage and no self-destruct path, so its codehash never changes. Neither read can serialise two different senders.
- **Admission vs execution.** If the sender re-delegates between the pool's admission run and execution, the decision at execution reads the new code and refuses it (`UnknownExecutor`); the protocol only counts the execution decision.

Tests: `test_7_UnknownExecutor_Unpinned`, `test_7_UnknownExecutor_Redelegated`, `test_6_NotAllowed_ContractSender`, and `test_CheckAndWillPayAgreeOnEveryCase`.

## Threat model

| Attacker | Goal | Answer |
|---|---|---|
| Any sender | Spend another sender's quota | `msg.sender == ctx.sender`; quota keyed by sender |
| Any sender | Get an arbitrary batch paid | Recipe match per step, mode word, inner-call target rules |
| Phishing app | Get the sponsor to pay for an approval to its own spender | Spender must equal the next recipe step's target |
| Phishing app | Leave an allowance it can use later | Approve amount must equal the amount the next step spends |
| Phishing app | Redirect swap output | Recipient argument must equal the sender |
| Any third party | Drive a user's account through its executor | Executor requires `msg.sender == address(this)` |
| User | Re-delegate to code that does something else under the same calldata | Codehash pinning: unknown code is declined |
| Griefer | Drain the sponsor with reverting batches | Each sender only spends their own quota; the gas cap bounds each reservation |
| Griefer | Serialise the sponsor | `willPay` writes only the sender's own slot |

Out of scope: a malicious token or router that is itself on a recipe. Recipes are reviewed additions for that reason.

## Platform rules that shape the design

| Rule | Source | Effect on Twofer |
|---|---|---|
| `calls` has exactly one element | `0x53` spec | Batching must happen inside the account's code |
| Sender code must be empty or a delegation | `0x53` spec | Two paths, chosen by the code prefix |
| `willPay` is a non-static call as the sender, depth 1 | `0x53` spec | `msg.sender == ctx.sender` is the identity check |
| Approved `willPay` writes survive a body revert | `0x53` spec | A reverted batch still spends quota |
| No authorization list in `0x53` | `0x53` spec (14 fields) | Delegation is a separate type-`0x04` transaction |
| `willPay` must be deterministic | Sponsor policy notes | No block values, no external calls |
| Settlement per block: `min(owed, L_prev, L_final)` | `0x53` spec | The vault is not a per-transaction write |
| The sponsor vault must hold the water level `M × G × P` | `0x53` spec | Pick the lowest workable max gas price before locking |

Sources and quotes: [EVIDENCE.md](EVIDENCE.md).

## Day-one checks

| Id | Check | Why it matters | Pass means |
|---|---|---|---|
| D1 | A `0x53` from an account with delegation code is accepted | The whole batch path depends on it | Included receipt, sponsor paid, sender balance unchanged |
| D2 | `EXTCODECOPY` / `EXTCODEHASH` of the sender work inside the `willPay` frame | The path selection reads the sender's code | Same decision from `check` and from inclusion |
| D3 | `willPay` gas for 1 to 4 inner calls | Decoding comes out of the transaction's gas | Published table; a 2-call recipe well under the cap |
| D4 | A relayer-paid type-`0x04` activates a zero-balance account | Zero-PHRS onboarding | Seen in a third party's run; repeat with the Twofer executor |
| D5 | A reverted batch leaves the allowance at 0 | The all-or-nothing claim | `allowance(user, router)` reads 0 after the receipt |
| D6 | Vault funded at the chosen max gas price | Nothing is sponsored below the water level | `lockedBalanceOf(sponsor) >= W`, a test `0x53` included |
