// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Base} from "./Base.t.sol";
import {TwoferExecutor} from "../src/TwoferExecutor.sol";

contract ExecutorTest is Base {
    function test_SelfCallRunsBothCallsAndLeavesNoAllowance() public {
        TwoferExecutor.Call[] memory calls = _honestSwap(A);
        vm.prank(A);
        TwoferExecutor(payable(A)).execute(SINGLE, abi.encode(calls));
        assertEq(tin.balanceOf(A), 900 ether, "spent 100 in");
        assertEq(tout.balanceOf(A), 100 ether, "received 100 out");
        assertEq(tin.allowance(A, address(router)), 0, "no allowance left");
    }

    function test_StrangerCannotDriveTheAccount() public {
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](1);
        calls[0] = TwoferExecutor.Call(address(tin), 0, abi.encodeWithSelector(tin.transfer.selector, C, 1000 ether));
        vm.prank(C);
        vm.expectRevert(TwoferExecutor.OnlySelf.selector);
        TwoferExecutor(payable(A)).execute(SINGLE, abi.encode(calls));
        assertEq(tin.balanceOf(A), 1000 ether);
    }

    function test_FailingCallRevertsTheWholeBatch() public {
        TwoferExecutor.Call[] memory calls = new TwoferExecutor.Call[](2);
        calls[0] = _approve(address(tin), address(router), 100 ether);
        calls[1] = _swap(100 ether, 101 ether, address(tin), A); // slippage: reverts
        vm.prank(A);
        vm.expectRevert(TwoferTestSwapSlippage);
        TwoferExecutor(payable(A)).execute(SINGLE, abi.encode(calls));
        assertEq(tin.allowance(A, address(router)), 0, "approve rolled back with the swap");
    }

    function test_OnlySingleBatchMode() public {
        bytes32 opData = bytes32(uint256(0x01000000000078210001) << 176);
        vm.prank(A);
        vm.expectRevert(abi.encodeWithSelector(TwoferExecutor.UnsupportedMode.selector, opData));
        TwoferExecutor(payable(A)).execute(opData, abi.encode(_honestSwap(A)));
    }

    function test_SupportsExecutionMode() public view {
        assertTrue(executor.supportsExecutionMode(SINGLE));
        assertFalse(executor.supportsExecutionMode(bytes32(0)));
    }
}

// selector of TwoferTestSwap.Slippage()
bytes4 constant TwoferTestSwapSlippage = bytes4(keccak256("Slippage()"));
