// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Pharos Atlantic native sponsorship interface (8-field PaymentContext, selector 0x1e0cf379).
/// @dev The node builds the context from the signed 0x53 transaction and calls willPay as the sender.
interface ISponsor {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    struct PaymentContext {
        uint256 chainId;
        address sender;
        uint64 nonce;
        uint64 gasLimit;
        uint256 maxFeePerGas;
        uint256 effectivePriorityFeePerGas;
        Call[] calls;
        bytes payerData;
    }

    function willPay(PaymentContext calldata ctx) external returns (bool);
}

/// @notice The parts of the Atlantic SponsorRegistry a payer uses.
interface ISponsorRegistry {
    function lock() external payable;
    function lockFor(address sponsor) external payable;
    function lockedBalanceOf(address sponsor) external view returns (uint256);
    function setMaxGasPrice(uint256 maxGasPrice) external;
    function maxGasPriceOf(address sponsor) external view returns (uint256);
    function withdraw(uint256 amount) external;
    function claim() external;
    function withdrawalOf(address sponsor) external view returns (uint256 amount, uint256 readyBlock);
}
