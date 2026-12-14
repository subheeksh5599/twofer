// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {TwoferExecutor} from "../src/TwoferExecutor.sol";
import {TwoferSponsor} from "../src/TwoferSponsor.sol";
import {ISponsor} from "../src/ISponsor.sol";
import {RecipeWords} from "../src/RecipeWords.sol";
import {TwoferTestToken, TwoferTestSwap, TwoferTestVault} from "../src/testenv/TwoferTestEnv.sol";

contract Base is Test {
    uint256 internal constant A_PK = 0xA11CE;
    uint256 internal constant B_PK = 0xB0B;
    uint256 internal constant C_PK = 0xC0C;
    address internal A;
    address internal B;
    address internal C;
    address internal constant REGISTRY = 0x6971878D08a820dCd2ac83a879752788aDE4F6C5;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal OWNER = makeAddr("owner");

    TwoferExecutor internal executor;
    TwoferSponsor internal sponsor;
    TwoferTestToken internal tin;
    TwoferTestToken internal tout;
    TwoferTestSwap internal router;
    TwoferTestVault internal vault;

    uint64 internal constant GAS = 300_000;
    uint256 internal constant FEE = 2 gwei;
    uint256 internal constant QUOTA = 1 ether;

    function setUp() public virtual {
        vm.chainId(688689);
        vm.warp(1_800_000_000);
        A = vm.addr(A_PK);
        B = vm.addr(B_PK);
        C = vm.addr(C_PK);
        executor = new TwoferExecutor();
        sponsor = new TwoferSponsor(OWNER, REGISTRY, 1_000_000);
        tin = new TwoferTestToken("Twofer In", "TWIN", 1_000_000 ether);
        tout = new TwoferTestToken("Twofer Out", "TWOUT", 1_000_000 ether);
        router = new TwoferTestSwap();
        vault = new TwoferTestVault(address(tin));
        tout.transfer(address(router), 500_000 ether);
        tin.transfer(A, 1_000 ether);
        tin.transfer(B, 1_000 ether);

        vm.startPrank(OWNER);
        sponsor.pinExecutor(address(executor), true);
        (uint256[] memory s1, uint256[][] memory c1) = RecipeWords.approveSwap(address(tin), address(router));
        sponsor.setRecipe(RecipeWords.APPROVE_SWAP, true, s1, c1);
        (uint256[] memory s2, uint256[][] memory c2) = RecipeWords.approveDeposit(address(tin), address(vault));
        sponsor.setRecipe(RecipeWords.APPROVE_DEPOSIT, true, s2, c2);
        (uint256[] memory s3, uint256[][] memory c3) = RecipeWords.approvePermit2(address(tin), PERMIT2);
        sponsor.setRecipe(RecipeWords.APPROVE_PERMIT2, false, s3, c3);
        sponsor.setQuota(A, QUOTA);
        sponsor.setQuota(B, QUOTA);
        vm.stopPrank();

        vm.signAndAttachDelegation(address(executor), A_PK);
    }

    // ---------------------------------------------------------------- builders

    function _approve(address token, address spender, uint256 amt) internal pure returns (TwoferExecutor.Call memory) {
        return TwoferExecutor.Call(token, 0, abi.encodeWithSelector(RecipeWords.APPROVE, spender, amt));
    }

    function _swap(uint256 amt, uint256 minOut, address tokenIn, address to) internal view returns (TwoferExecutor.Call memory) {
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = address(tout);
        return TwoferExecutor.Call(
            address(router), 0, abi.encodeWithSelector(RecipeWords.SWAP, amt, minOut, path, to, block.timestamp + 600)
        );
    }

    function _honestSwap(address who) internal view returns (TwoferExecutor.Call[] memory calls) {
        calls = new TwoferExecutor.Call[](2);
        calls[0] = _approve(address(tin), address(router), 100 ether);
        calls[1] = _swap(100 ether, 95 ether, address(tin), who);
    }

    function _executeData(bytes32 mode, TwoferExecutor.Call[] memory calls) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(TwoferExecutor.execute.selector, mode, abi.encode(calls));
    }

    bytes32 internal constant SINGLE = bytes32(uint256(1) << 248);

    function _ctx(address sender, address to, bytes memory data, bytes32 recipe)
        internal
        pure
        returns (ISponsor.PaymentContext memory ctx)
    {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call(to, 0, data);
        ctx = ISponsor.PaymentContext(688689, sender, 1, GAS, FEE, 0, calls, abi.encode(recipe));
    }

    function _batchCtx(address sender, TwoferExecutor.Call[] memory calls, bytes32 recipe)
        internal
        pure
        returns (ISponsor.PaymentContext memory)
    {
        return _ctx(sender, sender, _executeData(SINGLE, calls), recipe);
    }

    function _check(address caller, ISponsor.PaymentContext memory ctx) internal returns (uint8 r, uint8 s, uint8 a) {
        vm.prank(caller);
        (r,, s, a) = sponsor.check(ctx);
    }

    function _assertDecline(address caller, ISponsor.PaymentContext memory ctx, TwoferSponsor.Reason want) internal {
        (uint8 r,,) = _check(caller, ctx);
        assertEq(r, uint8(want), "check reason");
        uint256 qBefore = sponsor.quota(ctx.sender);
        vm.prank(caller);
        assertFalse(sponsor.willPay(ctx), "willPay must decline");
        assertEq(sponsor.quota(ctx.sender), qBefore, "a decline never moves quota");
    }
}
