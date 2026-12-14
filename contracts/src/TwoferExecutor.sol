// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @title TwoferExecutor
/// @notice Minimal ERC-7821 batch executor an EIP-7702 account delegates to.
/// @dev No storage, so nothing collides with what a previous delegate left behind.
///      Only the account itself can drive it: a 0x53 from the user to their own address
///      has msg.sender == address(this). Anyone else calling execute is refused.
contract TwoferExecutor {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    /// @dev ERC-7821 single batch, no opData: 0x01 followed by 31 zero bytes.
    bytes32 internal constant SINGLE_BATCH = bytes32(uint256(1) << 248);

    error OnlySelf();
    error UnsupportedMode(bytes32 mode);

    function execute(bytes32 mode, bytes calldata executionData) external payable {
        if (msg.sender != address(this)) revert OnlySelf();
        if (mode != SINGLE_BATCH) revert UnsupportedMode(mode);
        Call[] memory calls = abi.decode(executionData, (Call[]));
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory ret) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
        }
    }

    function supportsExecutionMode(bytes32 mode) external pure returns (bool) {
        return mode == SINGLE_BATCH;
    }

    receive() external payable {}
}
