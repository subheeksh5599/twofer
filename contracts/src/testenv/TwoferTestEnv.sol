// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @title TwoferTestToken
/// @notice A plain ERC-20 for exercising Twofer recipes on Atlantic testnet.
/// @dev The whole supply is minted once to the deployer. There is no mint function, so nobody
///      can conjure balance later; every balance on chain was transferred from the deployer.
contract TwoferTestToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error InsufficientBalance();
    error InsufficientAllowance();

    constructor(string memory name_, string memory symbol_, uint256 supply) {
        name = name_;
        symbol = symbol_;
        totalSupply = supply;
        balanceOf[msg.sender] = supply;
        emit Transfer(address(0), msg.sender, supply);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a < value) revert InsufficientAllowance();
        if (a != type(uint256).max) allowance[from][msg.sender] = a - value;
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) internal {
        if (balanceOf[from] < value) revert InsufficientBalance();
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

interface IERC20Min {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// @title TwoferTestSwap
/// @notice A fixed 1:1 swap with the router interface Twofer's approve + swap recipe names.
/// @dev Pays out of its own reserve of the output token, funded by the deployer. It pulls the
///      input token with transferFrom, so an approve is genuinely needed and genuinely spent.
contract TwoferTestSwap {
    error Expired();
    error BadPath();
    error Slippage();

    event Swapped(address indexed from, address indexed to, address tokenIn, address tokenOut, uint256 amount);

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts) {
        if (deadline < block.timestamp) revert Expired();
        if (path.length != 2) revert BadPath();
        if (amountIn < amountOutMin) revert Slippage();
        IERC20Min(path[0]).transferFrom(msg.sender, address(this), amountIn);
        IERC20Min(path[1]).transfer(to, amountIn);
        emit Swapped(msg.sender, to, path[0], path[1], amountIn);
        amounts = new uint256[](2);
        amounts[0] = amountIn;
        amounts[1] = amountIn;
    }
}

/// @title TwoferTestVault
/// @notice The ERC-4626 deposit entry point Twofer's approve + deposit recipe names, 1 share per asset.
contract TwoferTestVault {
    address public immutable asset;
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);

    constructor(address asset_) {
        asset = asset_;
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        IERC20Min(asset).transferFrom(msg.sender, address(this), assets);
        shares = assets;
        balanceOf[receiver] += shares;
        totalSupply += shares;
        emit Deposit(msg.sender, receiver, assets, shares);
    }
}
