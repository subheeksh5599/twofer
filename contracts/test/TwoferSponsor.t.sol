// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {TwoferExecutor} from "../src/TwoferExecutor.sol";
import {TwoferSponsor} from "../src/TwoferSponsor.sol";
import {ISponsor} from "../src/ISponsor.sol";
import {RecipeWords} from "../src/RecipeWords.sol";

contract SponsorTest is Base {
    // ---------------------------------------------------------------- approvals

    function test_ApprovesHonestSwapAndChargesTheReservation() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        (uint8 r,,) = _check(A, ctx);
        assertEq(r, 0);
        vm.expectEmit(true, true, false, false);
        emit TwoferSponsor.Approved(A, 1, RecipeWords.APPROVE_SWAP, 0, 0, bytes32(0));
        vm.prank(A);
        assertTrue(sponsor.willPay(ctx));
        assertEq(sponsor.quota(A), QUOTA - uint256(GAS) * FEE);
        assertEq(sponsor.quota(B), QUOTA, "B untouched");
    }

    function test_ApprovesDeposit() public {
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](2);
        calls[0] = _approve(address(tin), address(vault), 50 ether);
        calls[1] = TwoferExecutor.Call(address(vault), 0, abi.encodeWithSelector(RecipeWords.DEPOSIT, 50 ether, A));
        (uint8 r,,) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_DEPOSIT));
        assertEq(r, 0);
    }

    function test_PlainAccountOnlyApprovePermit2() public {
        bytes memory ok = abi.encodeWithSelector(RecipeWords.APPROVE, PERMIT2, 5 ether);
        (uint8 r,,) = _check(B, _ctx(B, address(tin), ok, RecipeWords.APPROVE_PERMIT2));
        assertEq(r, 0);
        bytes memory bad = abi.encodeWithSelector(RecipeWords.APPROVE, address(router), 5 ether);
        (r,,) = _check(B, _ctx(B, address(tin), bad, RecipeWords.APPROVE_PERMIT2));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
        _assertDecline(B, _ctx(B, address(tin), ok, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.NotAllowed);
        _assertDecline(B, _ctx(B, address(router), ok, RecipeWords.APPROVE_PERMIT2), TwoferSponsor.Reason.NotAllowed);
    }

    // ---------------------------------------------------------------- one refusal per reason code

    function test_1_SenderMismatch_CCannotSpendAsQuota() public {
        _assertDecline(C, _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.SenderMismatch);
    }

    function test_2_WrongChain() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        ctx.chainId = 1;
        _assertDecline(A, ctx, TwoferSponsor.Reason.WrongChain);
    }

    function test_3_Paused() public {
        vm.prank(OWNER);
        sponsor.setPaused(true);
        _assertDecline(A, _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.Paused);
    }

    function test_4_BadCall_Value() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        ctx.calls[0].value = 1;
        _assertDecline(A, ctx, TwoferSponsor.Reason.BadCall);
    }

    function test_5_GasAboveCap() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        ctx.gasLimit = 2_000_000;
        _assertDecline(A, ctx, TwoferSponsor.Reason.GasAboveCap);
    }

    function test_6_NotAllowed_ContractSender() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(address(vault), _honestSwap(address(vault)), RecipeWords.APPROVE_SWAP);
        _assertDecline(address(vault), ctx, TwoferSponsor.Reason.NotAllowed);
    }

    function test_7_UnknownExecutor_Unpinned() public {
        vm.prank(OWNER);
        sponsor.pinExecutor(address(executor), false);
        _assertDecline(A, _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.UnknownExecutor);
    }

    function test_7_UnknownExecutor_Redelegated() public {
        TwoferExecutor other = new TwoferExecutor();
        vm.signAndAttachDelegation(address(other), A_PK);
        _assertDecline(A, _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.UnknownExecutor);
    }

    function test_8_BadMode_OpData() public {
        bytes32 opData = bytes32(uint256(0x01000000000078210001) << 176);
        ISponsor.PaymentContext memory ctx = _ctx(A, A, _executeData(opData, _honestSwap(A)), RecipeWords.APPROVE_SWAP);
        _assertDecline(A, ctx, TwoferSponsor.Reason.BadMode);
    }

    function test_8_BadMode_NotASelfCall() public {
        ISponsor.PaymentContext memory ctx = _ctx(A, address(router), _executeData(SINGLE, _honestSwap(A)), RecipeWords.APPROVE_SWAP);
        _assertDecline(A, ctx, TwoferSponsor.Reason.BadMode);
    }

    function test_9_InnerValue() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[0].value = 1;
        _assertDecline(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.InnerValue);
    }

    function test_10_ForbiddenTarget_Sponsor() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[0].to = address(sponsor);
        _assertDecline(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.ForbiddenTarget);
    }

    function test_10_ForbiddenTarget_Registry() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[1].to = REGISTRY;
        _assertDecline(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.ForbiddenTarget);
    }

    function test_11_NotInRecipe_ThirdCall() public {
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](3);
        TwoferExecutor.Call[] memory h = _honestSwap(A);
        calls[0] = h[0];
        calls[1] = h[1];
        calls[2] = _approve(address(tin), C, type(uint256).max);
        (uint8 r, uint8 s,) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.NotInRecipe));
        assertEq(s, 2, "points at the smuggled call");
    }

    function test_11_NotInRecipe_MissingStep() public {
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](1);
        calls[0] = _approve(address(tin), address(router), 100 ether);
        _assertDecline(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.NotInRecipe);
    }

    function test_11_NotInRecipe_WrongTarget() public {
        // the swap calldata is sent to another contract (the vault) instead of the recipe's router
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[1].to = address(vault);
        _assertDecline(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.NotInRecipe);
    }

    function test_11_NotInRecipe_UnknownRecipe() public {
        _assertDecline(A, _batchCtx(A, _honestSwap(A), "no-such-recipe"), TwoferSponsor.Reason.NotInRecipe);
    }

    function test_12_ArgumentRefused_WrongSpender() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[0] = _approve(address(tin), C, 100 ether);
        (uint8 r, uint8 s, uint8 a) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
        assertEq(s, 0);
        assertEq(a, 0);
    }

    function test_12_ArgumentRefused_OverApprove() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[0] = _approve(address(tin), address(router), 150 ether);
        (uint8 r, uint8 s, uint8 a) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
        assertEq(s, 0);
        assertEq(a, 1);
    }

    function test_12_ArgumentRefused_RedirectedOutput() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[1] = _swap(100 ether, 95 ether, address(tin), C);
        (uint8 r, uint8 s, uint8 a) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
        assertEq(s, 1);
        assertEq(a, 3);
    }

    function test_12_ArgumentRefused_PathStartsElsewhere() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[1] = _swap(100 ether, 95 ether, address(tout), A);
        (uint8 r, uint8 s, uint8 a) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
        assertEq(s, 1);
        assertEq(a, 2);
    }

    function test_13_InsufficientQuota_C() public {
        vm.signAndAttachDelegation(address(executor), C_PK);
        _assertDecline(C, _batchCtx(C, _honestSwap(C), RecipeWords.APPROVE_SWAP), TwoferSponsor.Reason.InsufficientQuota);
    }

    // ---------------------------------------------------------------- storage and agreement

    function test_WillPayWritesOnlyTheSendersQuotaSlot() public {
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        vm.record();
        vm.prank(A);
        sponsor.willPay(ctx);
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        assertEq(writes.length, 1, "one slot written");
        assertEq(uint256(vm.load(address(sponsor), writes[0])), sponsor.spent(A), "the slot written is spent[A]");
        assertEq(writes[0], keccak256(abi.encode(A, uint256(3))), "spent mapping is slot 3");
    }

    function test_CheckAndWillPayAgreeOnEveryCase() public {
        // approval
        ISponsor.PaymentContext memory ok = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        vm.prank(A);
        (uint8 r,,,) = sponsor.check(ok);
        vm.prank(A);
        assertEq(sponsor.willPay(ok), r == 0);
        // refusal
        TwoferExecutor.Call[] memory bad = _honestSwap(A);
        bad[0] = _approve(address(tin), address(router), 150 ether);
        ISponsor.PaymentContext memory no = _batchCtx(A, bad, RecipeWords.APPROVE_SWAP);
        vm.prank(A);
        (r,,,) = sponsor.check(no);
        vm.prank(A);
        assertEq(sponsor.willPay(no), r == 0);
    }

    function test_QuotaRunsDownThenRefuses() public {
        vm.prank(OWNER);
        sponsor.setQuota(A, uint256(GAS) * FEE * 2);
        ISponsor.PaymentContext memory ctx = _batchCtx(A, _honestSwap(A), RecipeWords.APPROVE_SWAP);
        vm.startPrank(A);
        assertTrue(sponsor.willPay(ctx));
        assertTrue(sponsor.willPay(ctx));
        assertFalse(sponsor.willPay(ctx));
        vm.stopPrank();
        assertEq(sponsor.quota(A), 0);
    }

    function test_EndToEnd_ApprovedBatchRevertsAndLeavesNoAllowance() public {
        // the sponsor approves the shape, the body then reverts on slippage: allowance stays 0
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](2);
        calls[0] = _approve(address(tin), address(router), 100 ether);
        calls[1] = _swap(100 ether, 101 ether, address(tin), A);
        ISponsor.PaymentContext memory ctx = _batchCtx(A, calls, RecipeWords.APPROVE_SWAP);
        vm.prank(A);
        assertTrue(sponsor.willPay(ctx), "shape is a recipe");
        vm.prank(A);
        (bool ok,) = A.call(ctx.calls[0].data);
        assertFalse(ok, "body reverted");
        assertEq(tin.allowance(A, address(router)), 0);
        assertEq(sponsor.quota(A), QUOTA - uint256(GAS) * FEE, "reservation kept, as the protocol says");
    }

    function test_DefaultQuotaCoversNewSenders() public {
        vm.signAndAttachDelegation(address(executor), C_PK);
        ISponsor.PaymentContext memory ctx = _batchCtx(C, _honestSwap(C), RecipeWords.APPROVE_SWAP);
        (uint8 r,,) = _check(C, ctx);
        assertEq(r, uint8(TwoferSponsor.Reason.InsufficientQuota), "no default yet");
        vm.prank(OWNER);
        sponsor.setDefaultQuota(uint256(GAS) * FEE);
        (r,,) = _check(C, ctx);
        assertEq(r, 0, "default covers one batch");
        vm.prank(C);
        assertTrue(sponsor.willPay(ctx));
        assertEq(sponsor.quota(C), 0, "and only one");
        vm.prank(C);
        assertFalse(sponsor.willPay(ctx));
    }

    function test_OverrideReplacesTheDefault() public {
        vm.startPrank(OWNER);
        sponsor.setDefaultQuota(1 ether);
        sponsor.setQuota(C, 5 wei);
        vm.stopPrank();
        assertEq(sponsor.quota(C), 5);
        assertEq(sponsor.quota(makeAddr("anyone")), 1 ether);
        vm.prank(OWNER);
        sponsor.setQuota(C, 0);
        assertEq(sponsor.quota(C), 1 ether, "0 returns to the default");
    }

    function test_OnlyOwnerConfigures() public {
        vm.expectRevert(TwoferSponsor.NotOwner.selector);
        sponsor.setQuota(C, 1 ether);
        vm.expectRevert(TwoferSponsor.NotOwner.selector);
        sponsor.pinExecutor(address(executor), true);
    }

    function test_RecipeReadBack() public view {
        (bool exists, bool batch, bytes32 h, uint256[] memory steps, uint256[][] memory conds) =
            sponsor.getRecipe(RecipeWords.APPROVE_SWAP);
        assertTrue(exists && batch);
        assertTrue(h != bytes32(0));
        assertEq(steps.length, 2);
        assertEq(conds[1].length, 2);
        assertEq(sponsor.recipeCount(), 3);
    }

    function testFuzz_OverApprovalAlwaysRefused(uint96 extra) public {
        vm.assume(extra > 0);
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        calls[0] = _approve(address(tin), address(router), 100 ether + uint256(extra));
        (uint8 r,,) = _check(A, _batchCtx(A, calls, RecipeWords.APPROVE_SWAP));
        assertEq(r, uint8(TwoferSponsor.Reason.ArgumentRefused));
    }

    function _unused(Vm.Log memory) internal pure {}
}
