// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

interface IERC20Transfer {
    function transfer(address to, uint256 value) external returns (bool);
}

/// @title TwoferTokenFaucet
/// @notice Hands out the test input token so anyone can try a recipe. One drip per address per hour.
contract TwoferTokenFaucet {
    IERC20Transfer public immutable token;
    uint256 public immutable amount;
    uint256 public constant COOLDOWN = 1 hours;
    mapping(address => uint256) public lastDrip;

    event Dripped(address indexed to, uint256 amount);

    error TooSoon(uint256 nextAt);

    constructor(IERC20Transfer token_, uint256 amount_) {
        token = token_;
        amount = amount_;
    }

    /// @notice Send `amount` test tokens to `to`. Anyone may pay the gas for anyone.
    function drip(address to) external {
        uint256 next = lastDrip[to] + COOLDOWN;
        if (lastDrip[to] != 0 && block.timestamp < next) revert TooSoon(next);
        lastDrip[to] = block.timestamp;
        token.transfer(to, amount);
        emit Dripped(to, amount);
    }
}
