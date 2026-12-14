// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {ISponsor, ISponsorRegistry} from "./ISponsor.sol";

/// @title TwoferSponsor
/// @notice A willPay policy that pays for approve + action as ONE sponsored transaction.
///         Plain accounts get a single-call recipe (approve to Permit2). EIP-7702 accounts
///         delegated to a pinned executor get batch recipes, checked argument by argument,
///         so the sponsor never pays for an approval that outlives the call that spends it.
/// @dev    Rules this follows on Atlantic:
///         - deterministic: no block values, no external calls;
///         - willPay writes exactly one slot, spent[sender];
///         - declines return false (never revert on a well-formed context), so check() can say why.
contract TwoferSponsor is ISponsor {
    // ------------------------------------------------------------------ reasons

    /// @dev Order matches the decision rule in docs/DESIGN.md.
    enum Reason {
        Approved, // 0
        SenderMismatch, // 1
        WrongChain, // 2
        Paused, // 3
        BadCall, // 4
        GasAboveCap, // 5
        NotAllowed, // 6
        UnknownExecutor, // 7
        BadMode, // 8
        InnerValue, // 9
        ForbiddenTarget, // 10
        NotInRecipe, // 11
        ArgumentRefused, // 12
        InsufficientQuota // 13
    }

    /// @dev Condition kinds packed into rule words (see setRecipe).
    uint8 internal constant SENDER = 1;
    uint8 internal constant CONSTANT = 2;
    uint8 internal constant TARGET_OF_STEP = 3;
    uint8 internal constant EQUALS_ARG = 4;
    uint8 internal constant PATH_STARTS_WITH = 5;
    uint8 internal constant MAX = 6;

    uint256 public constant CHAIN_ID = 688689;
    uint256 public constant MAX_INNER_CALLS = 4;
    bytes4 internal constant EXECUTE = 0xe9ae5c53; // execute(bytes32,bytes)
    bytes32 internal constant SINGLE_BATCH = bytes32(uint256(1) << 248);
    uint256 internal constant MAX_EXECUTION_DATA = 4096;

    // ------------------------------------------------------------------ storage

    struct Recipe {
        bool exists;
        bool batch; // true: delegated accounts, false: plain accounts (one step)
        bytes32 rulesHash; // keccak256 of every rule word, carried in Approved as policyHash
        uint256[] steps; // per step: target (bits 0..159) | selector (bits 160..191)
    }

    address public owner;
    address public immutable registry;
    bool public paused;
    uint64 public maxGasPerTx;

    /// @notice What every sender may reserve in total unless the owner set a limit for them.
    uint256 public defaultQuota;
    /// @dev Per-sender limit set by the owner; 0 means "use defaultQuota". Read-only inside willPay.
    mapping(address sender => uint256) public quotaOverride;
    /// @dev The only slot willPay writes.
    mapping(address sender => uint256) public spent;
    mapping(address executor => bytes32) public pinnedCodehash;
    mapping(bytes32 id => Recipe) internal _recipes;
    /// @dev conditions per (recipe, step): kind | arg<<8 | refStep<<16 | refArg<<24 | value<<96 (value up to 160 bits)
    mapping(bytes32 id => mapping(uint256 step => uint256[])) internal _conds;
    bytes32[] public recipeIds;

    // ------------------------------------------------------------------ events

    event Approved(
        address indexed sender, uint64 nonce, bytes32 indexed recipeId, uint256 reserve, uint256 remaining, bytes32 policyHash
    );
    event RecipeSet(bytes32 indexed id, bool batch, uint256 steps, bytes32 rulesHash);
    event RecipeRetired(bytes32 indexed id);
    event QuotaSet(address indexed sender, uint256 quota);
    event DefaultQuotaSet(uint256 quota);
    event ExecutorPinned(address indexed executor, bytes32 codehash);
    event GasCapSet(uint64 maxGasPerTx);
    event PausedSet(bool paused);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error BadRecipe();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, address registry_, uint64 maxGasPerTx_) {
        owner = owner_;
        registry = registry_;
        maxGasPerTx = maxGasPerTx_;
        emit OwnerChanged(owner_);
        emit GasCapSet(maxGasPerTx_);
    }

    // ------------------------------------------------------------------ the payer

    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external returns (bool) {
        (Reason r, uint256 reserve,,) = _decide(ctx, msg.sender);
        if (r != Reason.Approved) return false;
        uint256 used = spent[ctx.sender] + reserve;
        spent[ctx.sender] = used;
        uint256 remaining = limitOf(ctx.sender) - used; // _decide checked the limit covers it
        bytes32 id = bytes32(ctx.payerData);
        emit Approved(ctx.sender, ctx.nonce, id, reserve, remaining, _recipes[id].rulesHash);
        return true;
    }

    /// @notice The same rule as willPay without writing. Call it with eth_call FROM the sender.
    /// @return reason  a Reason code (0 = would pay)
    /// @return reserveWei  gasLimit x maxFeePerGas
    /// @return step  index of the inner call a refusal points at (type(uint8).max when none)
    /// @return arg  index of the argument a refusal points at (type(uint8).max when none)
    function check(PaymentContext calldata ctx)
        external
        view
        returns (uint8 reason, uint256 reserveWei, uint8 step, uint8 arg)
    {
        (Reason r, uint256 res, uint8 s, uint8 a) = _decide(ctx, msg.sender);
        return (uint8(r), res, s, a);
    }

    // ------------------------------------------------------------------ owner

    function setRecipe(bytes32 id, bool batch, uint256[] calldata steps, uint256[][] calldata conds) external onlyOwner {
        if (id == bytes32(0) || steps.length == 0 || steps.length != conds.length) revert BadRecipe();
        if (!batch && steps.length != 1) revert BadRecipe();
        if (batch && steps.length > MAX_INNER_CALLS) revert BadRecipe();
        Recipe storage r = _recipes[id];
        if (!r.exists) recipeIds.push(id);
        uint256 old = r.steps.length;
        for (uint256 i; i < old; ++i) {
            delete _conds[id][i];
        }
        delete r.steps;
        bytes memory all;
        for (uint256 i; i < steps.length; ++i) {
            r.steps.push(steps[i]);
            all = abi.encodePacked(all, steps[i]);
            for (uint256 j; j < conds[i].length; ++j) {
                uint256 w = conds[i][j];
                uint8 kind = uint8(w);
                if (kind == 0 || kind > MAX) revert BadRecipe();
                if ((kind == TARGET_OF_STEP || kind == EQUALS_ARG) && uint8(w >> 16) >= steps.length) revert BadRecipe();
                _conds[id][i].push(w);
                all = abi.encodePacked(all, w);
            }
        }
        r.exists = true;
        r.batch = batch;
        r.rulesHash = keccak256(abi.encodePacked(batch, all));
        emit RecipeSet(id, batch, steps.length, r.rulesHash);
    }

    function retireRecipe(bytes32 id) external onlyOwner {
        _recipes[id].exists = false;
        emit RecipeRetired(id);
    }

    /// @notice Pin an executor at its CURRENT runtime codehash. Re-pin after any redeploy.
    function pinExecutor(address executor, bool pinned) external onlyOwner {
        bytes32 h = pinned ? executor.codehash : bytes32(0);
        if (pinned && (h == bytes32(0) || executor.code.length == 0)) revert BadRecipe();
        pinnedCodehash[executor] = h;
        emit ExecutorPinned(executor, h);
    }

    /// @notice Set one sender's total limit (0 returns them to the default).
    function setQuota(address sender, uint256 amount) external onlyOwner {
        quotaOverride[sender] = amount;
        emit QuotaSet(sender, amount);
    }

    function setDefaultQuota(uint256 amount) external onlyOwner {
        defaultQuota = amount;
        emit DefaultQuotaSet(amount);
    }

    function limitOf(address sender) public view returns (uint256) {
        uint256 o = quotaOverride[sender];
        return o == 0 ? defaultQuota : o;
    }

    /// @notice What the sender can still reserve.
    function quota(address sender) public view returns (uint256) {
        uint256 l = limitOf(sender);
        uint256 s = spent[sender];
        return s >= l ? 0 : l - s;
    }

    function setMaxGasPerTx(uint64 cap) external onlyOwner {
        maxGasPerTx = cap;
        emit GasCapSet(cap);
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit PausedSet(p);
    }

    function setOwner(address o) external onlyOwner {
        owner = o;
        emit OwnerChanged(o);
    }

    // ------------------------------------------------------------------ vault (the registry keys on msg.sender, so the sponsor calls it)

    event VaultFunded(uint256 amount, uint256 lockedAfter);
    event VaultMaxGasPriceSet(uint256 maxGasPrice);
    event VaultExitRequested(uint256 amount);
    event VaultExitClaimed(uint256 amount);

    /// @notice Set the registry's gas-price cap for this payer. Do it before locking: it moves the water level.
    function setVaultMaxGasPrice(uint256 maxGasPrice) external onlyOwner {
        ISponsorRegistry(registry).setMaxGasPrice(maxGasPrice);
        emit VaultMaxGasPriceSet(maxGasPrice);
    }

    /// @notice Lock msg.value in the registry for this payer.
    function fundVault() external payable onlyOwner {
        ISponsorRegistry(registry).lock{value: msg.value}();
        emit VaultFunded(msg.value, ISponsorRegistry(registry).lockedBalanceOf(address(this)));
    }

    /// @notice Full exit (the registry allows nothing else). Sponsorship stops at once.
    function requestVaultExit() external onlyOwner {
        uint256 locked = ISponsorRegistry(registry).lockedBalanceOf(address(this));
        ISponsorRegistry(registry).withdraw(locked);
        emit VaultExitRequested(locked);
    }

    /// @notice After the registry's delay, pull the exit and pass it to the owner.
    function claimVaultExit() external onlyOwner {
        ISponsorRegistry(registry).claim();
        uint256 bal = address(this).balance;
        (bool ok,) = owner.call{value: bal}("");
        require(ok, "send failed");
        emit VaultExitClaimed(bal);
    }

    receive() external payable {
        // only the registry pays this contract (exit claims)
        require(msg.sender == registry, "registry only");
    }

    // ------------------------------------------------------------------ reads

    function recipeCount() external view returns (uint256) {
        return recipeIds.length;
    }

    function getRecipe(bytes32 id)
        external
        view
        returns (bool exists, bool batch, bytes32 rulesHash, uint256[] memory steps, uint256[][] memory conds)
    {
        Recipe storage r = _recipes[id];
        conds = new uint256[][](r.steps.length);
        for (uint256 i; i < r.steps.length; ++i) {
            conds[i] = _conds[id][i];
        }
        return (r.exists, r.batch, r.rulesHash, r.steps, conds);
    }

    // ------------------------------------------------------------------ the rule

    uint8 internal constant NONE = type(uint8).max;

    function _decide(PaymentContext calldata ctx, address caller)
        internal
        view
        returns (Reason, uint256 reserve, uint8 step, uint8 arg)
    {
        reserve = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        // 1-5: identity, chain, pause, shape, gas
        if (caller != ctx.sender) return (Reason.SenderMismatch, reserve, NONE, NONE);
        if (ctx.chainId != CHAIN_ID) return (Reason.WrongChain, reserve, NONE, NONE);
        if (paused) return (Reason.Paused, reserve, NONE, NONE);
        if (ctx.calls.length != 1 || ctx.calls[0].value != 0) return (Reason.BadCall, reserve, NONE, NONE);
        if (ctx.gasLimit > maxGasPerTx) return (Reason.GasAboveCap, reserve, NONE, NONE);

        Call calldata call = ctx.calls[0];
        bytes32 id = ctx.payerData.length == 32 ? bytes32(ctx.payerData) : bytes32(0);
        Recipe storage recipe = _recipes[id];

        // 6: the sender's code picks the path
        bytes memory code = ctx.sender.code;
        if (code.length == 0) {
            if (!recipe.exists || recipe.batch) return (Reason.NotAllowed, reserve, 0, NONE);
            if (!_stepMatches(recipe.steps[0], call.to, call.data)) return (Reason.NotAllowed, reserve, 0, NONE);
            Call[] memory one = new Call[](1);
            one[0] = Call(call.to, 0, call.data);
            (bool ok, uint8 a) = _conditionsHold(id, 0, one, ctx.sender);
            if (!ok) return (Reason.ArgumentRefused, reserve, 0, a);
        } else {
            if (code.length != 23 || bytes3(code) != 0xef0100) return (Reason.NotAllowed, reserve, NONE, NONE);
            address delegate = _delegateOf(code);
            bytes32 pin = pinnedCodehash[delegate];
            if (pin == bytes32(0) || pin != delegate.codehash) return (Reason.UnknownExecutor, reserve, NONE, NONE);

            // 7: a self-call to execute in single-batch mode
            bytes calldata data = call.data;
            if (call.to != ctx.sender || data.length < 4 + 64 || bytes4(data[:4]) != EXECUTE) {
                return (Reason.BadMode, reserve, NONE, NONE);
            }
            (bytes32 mode, bytes memory executionData) = abi.decode(data[4:], (bytes32, bytes));
            if (mode != SINGLE_BATCH) return (Reason.BadMode, reserve, NONE, NONE);

            // 8: every inner call matches the named recipe
            if (!recipe.exists || !recipe.batch) return (Reason.NotInRecipe, reserve, NONE, NONE);
            if (executionData.length > MAX_EXECUTION_DATA) return (Reason.NotInRecipe, reserve, NONE, NONE);
            Call[] memory inner = abi.decode(executionData, (Call[]));
            if (inner.length == 0 || inner.length > MAX_INNER_CALLS) return (Reason.NotInRecipe, reserve, NONE, NONE);
            // shape first (value, target, recipe step) over every call, then arguments:
            // an argument condition may point at a later call, so it is only read once that call is known good
            uint256 n = recipe.steps.length;
            for (uint256 i; i < inner.length; ++i) {
                // forge-lint: disable-next-line(unsafe-typecast)
                uint8 si = uint8(i);
                if (inner[i].value != 0) return (Reason.InnerValue, reserve, si, NONE);
                address to = inner[i].to;
                if (to == ctx.sender || to == address(this) || to == registry) {
                    return (Reason.ForbiddenTarget, reserve, si, NONE);
                }
                if (i >= n || !_stepMatches(recipe.steps[i], to, inner[i].data)) {
                    return (Reason.NotInRecipe, reserve, si, NONE);
                }
            }
            if (inner.length < n) return (Reason.NotInRecipe, reserve, NONE, NONE);
            for (uint256 i; i < inner.length; ++i) {
                (bool ok, uint8 a) = _conditionsHold(id, i, inner, ctx.sender);
                // forge-lint: disable-next-line(unsafe-typecast)
                if (!ok) return (Reason.ArgumentRefused, reserve, uint8(i), a);
            }
        }

        // 9: quota
        if (quota(ctx.sender) < reserve) return (Reason.InsufficientQuota, reserve, NONE, NONE);
        return (Reason.Approved, reserve, NONE, NONE);
    }

    function _delegateOf(bytes memory code) internal pure returns (address d) {
        assembly {
            // 23 bytes: ef 01 00 | 20-byte address. Load the word at offset 3 and keep the top 20 bytes.
            d := shr(96, mload(add(code, 35)))
        }
    }

    function _stepMatches(uint256 stepWord, address to, bytes memory data) internal pure returns (bool) {
        // forge-lint: disable-next-line(unsafe-typecast)
        address target = address(uint160(stepWord));
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes4 sel = bytes4(uint32(stepWord >> 160));
        return to == target && data.length >= 4 && bytes4(data) == sel;
    }

    function _conditionsHold(bytes32 id, uint256 i, Call[] memory calls, address sender)
        internal
        view
        returns (bool, uint8)
    {
        uint256[] storage cs = _conds[id][i];
        for (uint256 j; j < cs.length; ++j) {
            uint256 w = cs[j];
            uint8 kind = uint8(w);
            uint8 argIx = uint8(w >> 8);
            (bool have, uint256 v) = _argWord(calls[i].data, argIx);
            if (!have) return (false, argIx);
            bool ok;
            if (kind == SENDER) {
                ok = v == uint256(uint160(sender));
            } else if (kind == CONSTANT) {
                ok = v == (w >> 96);
            } else if (kind == MAX) {
                ok = v <= (w >> 96);
            } else if (kind == TARGET_OF_STEP) {
                uint8 ref = uint8(w >> 16);
                ok = ref < calls.length && v == uint256(uint160(calls[ref].to));
            } else if (kind == EQUALS_ARG) {
                uint8 ref = uint8(w >> 16);
                if (ref < calls.length) {
                    (bool h2, uint256 v2) = _argWord(calls[ref].data, uint8(w >> 24));
                    ok = h2 && v == v2;
                }
            } else if (kind == PATH_STARTS_WITH) {
                // v is the offset of an address[] relative to the start of the arguments
                (bool h2, uint256 len) = _wordAt(calls[i].data, 4 + v);
                (bool h3, uint256 first) = _wordAt(calls[i].data, 4 + v + 32);
                ok = h2 && h3 && len > 0 && first == (w >> 96);
            }
            if (!ok) return (false, argIx);
        }
        return (true, NONE);
    }

    function _argWord(bytes memory data, uint8 i) internal pure returns (bool, uint256) {
        return _wordAt(data, 4 + uint256(i) * 32);
    }

    function _wordAt(bytes memory data, uint256 offset) internal pure returns (bool, uint256 v) {
        if (offset > data.length || data.length - offset < 32) return (false, 0);
        assembly {
            v := mload(add(add(data, 32), offset))
        }
        return (true, v);
    }
}
