// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Base} from "./Base.t.sol";
import {TwoferTokenFaucet, IERC20Transfer} from "../src/testenv/TwoferTokenFaucet.sol";

contract FaucetTest is Base {
    function test_DripOncePerHour() public {
        TwoferTokenFaucet f = new TwoferTokenFaucet(IERC20Transfer(address(tin)), 100 ether);
        tin.transfer(address(f), 1000 ether);
        f.drip(C);
        assertEq(tin.balanceOf(C), 100 ether);
        vm.expectRevert(abi.encodeWithSelector(TwoferTokenFaucet.TooSoon.selector, block.timestamp + 1 hours));
        f.drip(C);
        vm.warp(block.timestamp + 1 hours);
        f.drip(C);
        assertEq(tin.balanceOf(C), 200 ether);
    }
}
