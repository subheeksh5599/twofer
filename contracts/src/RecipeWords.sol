// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Packs recipes into the rule words TwoferSponsor.setRecipe stores.
/// @dev step word: target (bits 0..159) | selector (bits 160..191)
///      condition word: kind (0..7) | arg (8..15) | refStep (16..23) | refArg (24..31) | value (96..255)
library RecipeWords {
    uint8 internal constant SENDER = 1;
    uint8 internal constant CONSTANT = 2;
    uint8 internal constant TARGET_OF_STEP = 3;
    uint8 internal constant EQUALS_ARG = 4;
    uint8 internal constant PATH_STARTS_WITH = 5;
    uint8 internal constant MAX = 6;

    bytes32 internal constant APPROVE_SWAP = "approve-swap-v1";
    bytes32 internal constant APPROVE_DEPOSIT = "approve-deposit-v1";
    bytes32 internal constant APPROVE_PERMIT2 = "approve-permit2-v1";

    bytes4 internal constant APPROVE = 0x095ea7b3;
    bytes4 internal constant SWAP = 0x38ed1739;
    bytes4 internal constant DEPOSIT = 0x6e553f65;

    function step(address target, bytes4 selector) internal pure returns (uint256) {
        return uint256(uint160(target)) | (uint256(uint32(selector)) << 160);
    }

    function cond(uint8 kind, uint8 arg, uint8 refStep, uint8 refArg, uint256 value) internal pure returns (uint256) {
        require(value < (uint256(1) << 160), "value too wide");
        return uint256(kind) | (uint256(arg) << 8) | (uint256(refStep) << 16) | (uint256(refArg) << 24) | (value << 96);
    }

    function addr(address a) internal pure returns (uint256) {
        return uint256(uint160(a));
    }

    /// Recipe 1: TOKEN_IN.approve(spender = step 1 target, amount = step 1 amountIn);
    ///           ROUTER.swapExactTokensForTokens(.., path[0] = TOKEN_IN, to = sender, ..)
    function approveSwap(address tokenIn, address router)
        internal
        pure
        returns (uint256[] memory steps, uint256[][] memory conds)
    {
        steps = new uint256[](2);
        steps[0] = step(tokenIn, APPROVE);
        steps[1] = step(router, SWAP);
        conds = new uint256[][](2);
        conds[0] = new uint256[](2);
        conds[0][0] = cond(TARGET_OF_STEP, 0, 1, 0, 0);
        conds[0][1] = cond(EQUALS_ARG, 1, 1, 0, 0);
        conds[1] = new uint256[](2);
        conds[1][0] = cond(PATH_STARTS_WITH, 2, 0, 0, addr(tokenIn));
        conds[1][1] = cond(SENDER, 3, 0, 0, 0);
    }

    /// Recipe 2: ASSET.approve(spender = step 1 target, amount = step 1 assets); VAULT.deposit(.., receiver = sender)
    function approveDeposit(address asset, address vault)
        internal
        pure
        returns (uint256[] memory steps, uint256[][] memory conds)
    {
        steps = new uint256[](2);
        steps[0] = step(asset, APPROVE);
        steps[1] = step(vault, DEPOSIT);
        conds = new uint256[][](2);
        conds[0] = new uint256[](2);
        conds[0][0] = cond(TARGET_OF_STEP, 0, 1, 0, 0);
        conds[0][1] = cond(EQUALS_ARG, 1, 1, 0, 0);
        conds[1] = new uint256[](1);
        conds[1][0] = cond(SENDER, 1, 0, 0, 0);
    }

    /// Recipe 3 (plain accounts): TOKEN.approve(spender = Permit2, amount)
    function approvePermit2(address token, address permit2)
        internal
        pure
        returns (uint256[] memory steps, uint256[][] memory conds)
    {
        steps = new uint256[](1);
        steps[0] = step(token, APPROVE);
        conds = new uint256[][](1);
        conds[0] = new uint256[](1);
        conds[0][0] = cond(CONSTANT, 0, 0, 0, addr(permit2));
    }
}
