// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Base} from "./Base.t.sol";
import {TwoferSponsor} from "../src/TwoferSponsor.sol";

/// @dev Stand-in with the registry's keyed-by-msg.sender behaviour.
contract FakeRegistry {
    mapping(address => uint256) public lockedBalanceOf;
    mapping(address => uint256) public maxGasPriceOf;
    mapping(address => uint256) public pending;

    function setMaxGasPrice(uint256 p) external {
        maxGasPriceOf[msg.sender] = p;
    }

    function lock() external payable {
        lockedBalanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        require(amount == lockedBalanceOf[msg.sender], "full exit only");
        lockedBalanceOf[msg.sender] = 0;
        pending[msg.sender] = amount;
    }

    function claim() external {
        uint256 a = pending[msg.sender];
        pending[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok);
    }
}

contract VaultTest is Base {
    FakeRegistry reg;
    TwoferSponsor s;

    function setUp() public override {
        super.setUp();
        reg = new FakeRegistry();
        s = new TwoferSponsor(OWNER, address(reg), 500_000);
        vm.deal(OWNER, 10 ether);
    }

    function test_CapFundExitClaim() public {
        vm.startPrank(OWNER);
        s.setVaultMaxGasPrice(1 gwei);
        s.fundVault{value: 3 ether}();
        assertEq(reg.maxGasPriceOf(address(s)), 1 gwei);
        assertEq(reg.lockedBalanceOf(address(s)), 3 ether);
        s.requestVaultExit();
        assertEq(reg.lockedBalanceOf(address(s)), 0);
        uint256 before = OWNER.balance;
        s.claimVaultExit();
        assertEq(OWNER.balance - before, 3 ether, "exit lands with the owner");
        vm.stopPrank();
    }

    function test_VaultIsOwnerOnly() public {
        vm.deal(C, 1 ether);
        vm.startPrank(C);
        vm.expectRevert(TwoferSponsor.NotOwner.selector);
        s.fundVault{value: 1 ether}();
        vm.expectRevert(TwoferSponsor.NotOwner.selector);
        s.requestVaultExit();
        vm.expectRevert(TwoferSponsor.NotOwner.selector);
        s.setVaultMaxGasPrice(1);
        vm.stopPrank();
    }

    function test_StrangersCannotSendPHRS() public {
        vm.deal(C, 1 ether);
        vm.prank(C);
        (bool ok,) = address(s).call{value: 1 ether}("");
        assertFalse(ok);
    }
}
