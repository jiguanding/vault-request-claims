// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.31;

import {ERC7540} from "contracts/token/ERC20/extensions/ERC7540.sol";
import {ERC20} from "contracts/token/ERC20/ERC20.sol";
import {IDepositClaimById, IRedeemClaimById} from "../../src/IRequestClaims.sol";

contract LocalAsset is ERC20("Local units", "UNITS") {
    function issue(uint256 n) external {
        _mint(msg.sender, n);
    }
}

// Local fixture only. Three epochs, a closed pair of tokens, one unit per share,
// and an unrestricted test driver. The host provides both ordinary claim paths,
// operator checks, custody, share accounting and the standard settlement logs.
contract ThreeEpochs is ERC7540, IDepositClaimById, IRedeemClaimById {
    struct Epoch {
        bool ready;
        mapping(bool depositSide => uint256) amount;
        mapping(bool depositSide => mapping(address controller => uint256)) left;
    }

    mapping(uint256 id => Epoch) private epochs;
    mapping(bool depositSide => uint256) private unclaimed;
    uint256 private current = 1;
    bool private immutable escrow;
    bool private immutable whole;

    error InvalidClaim();
    error Unavailable();

    constructor(bool useEscrow, bool wholeOnly)
        ERC20("Local shares", "SHARES") ERC7540(new LocalAsset())
    {
        escrow = useEscrow;
        whole = wholeOnly;
    }

    function supportsInterface(bytes4 id) public view override returns (bool) {
        return id == type(IDepositClaimById).interfaceId || id == type(IRedeemClaimById).interfaceId ||
            super.supportsInterface(id);
    }

    function claimDeposit(uint256 id, uint256 n, address r, address c)
        external onlyOperatorOrController(true, c, _msgSender()) returns (uint256)
    {
        _select(true, id, n, r, c);
        _deposit(c, r, n, n);
        return n;
    }

    function claimRedeem(uint256 id, uint256 n, address r, address c)
        external onlyOperatorOrController(true, c, _msgSender()) returns (uint256)
    {
        _select(false, id, n, r, c);
        _withdraw(_msgSender(), r, c, n, n);
        return n;
    }

    function _select(bool dep, uint256 id, uint256 n, address r, address c) private {
        if (id == 0 || n == 0 || c == address(0) || r == address(0)) revert InvalidClaim();
        if (whole && n != epochs[id].left[dep][c]) revert Unavailable();
        _debit(dep, id, c, n);
    }

    // One source of truth for the selected and ordinary entry points.
    function _debit(bool dep, uint256 id, address c, uint256 n) private {
        Epoch storage e = epochs[id];
        if (!e.ready || n > e.left[dep][c]) revert Unavailable();
        e.left[dep][c] -= n;
        unclaimed[dep] -= n;
    }

    function closeEpoch() external {
        require(current <= 3);
        ++current;
    }

    // A closed epoch becomes claimable for all of its controllers at once.
    function release(uint256 id) external {
        Epoch storage e = epochs[id];
        require(id != 0 && id < current && !e.ready);
        e.ready = true;
        for (uint256 i; i < 2; ++i) {
            bool dep = i == 0;
            uint256 n = e.amount[dep];
            unclaimed[dep] += n;
            if (escrow && n != 0) {
                if (dep) _mintSharesOnDepositFulfill(n, n);
                else _burnSharesOnRedeemFulfill(n, n);
            }
        }
        require(_isSolvent());
    }

    function _requestDeposit(uint256 n, address c, address owner, uint256 id) internal override {
        super._requestDeposit(n, c, owner, id);
        _record(true, id, c, n);
    }

    function _requestRedeem(uint256 n, address c, address owner, uint256 id) internal override {
        super._requestRedeem(n, c, owner, id);
        _record(false, id, c, n);
    }

    function _record(bool dep, uint256 id, address c, uint256 n) private {
        require(id == current && id <= 3 && c != address(0) && n > 0);
        epochs[id].amount[dep] += n;
        epochs[id].left[dep][c] += n;
    }

    // Ordinary calls take the earliest input first and stop at a pending head.
    function _limit(bool dep, address c) private view returns (uint256 sum) {
        for (uint256 id = 1; id <= 3; ++id) {
            uint256 n = epochs[id].left[dep][c];
            if (n != 0 && !epochs[id].ready) break;
            sum += n;
        }
    }

    function _ordinary(bool dep, address c, uint256 n) private returns (uint256) {
        uint256 remaining = n;
        for (uint256 id = 1; id <= 3 && remaining != 0; ++id) {
            uint256 q = epochs[id].left[dep][c];
            if (q == 0) continue;
            uint256 take = q < remaining ? q : remaining;
            _debit(dep, id, c, take);
            remaining -= take;
        }
        if (remaining != 0) revert Unavailable();
        return n;
    }

    function _pendingDepositRequest(uint256 id, address c) internal view override returns (uint256) {
        return epochs[id].ready ? 0 : epochs[id].left[true][c];
    }
    function _claimableDepositRequest(uint256 id, address c) internal view override returns (uint256) {
        return epochs[id].ready ? epochs[id].left[true][c] : 0;
    }
    function _pendingRedeemRequest(uint256 id, address c) internal view override returns (uint256) {
        return epochs[id].ready ? 0 : epochs[id].left[false][c];
    }
    function _claimableRedeemRequest(uint256 id, address c) internal view override returns (uint256) {
        return epochs[id].ready ? epochs[id].left[false][c] : 0;
    }

    function _consumeClaimableDeposit(uint256 n, address c) internal override returns (uint256) {
        return _ordinary(true, c, n);
    }
    function _consumeClaimableMint(uint256 n, address c) internal override returns (uint256) {
        return _ordinary(true, c, n);
    }
    function _consumeClaimableRedeem(uint256 n, address c) internal override returns (uint256) {
        return _ordinary(false, c, n);
    }
    function _consumeClaimableWithdraw(uint256 n, address c) internal override returns (uint256) {
        return _ordinary(false, c, n);
    }

    function _isDepositAsync() internal pure override returns (bool) { return true; }
    function _isRedeemAsync() internal pure override returns (bool) { return true; }
    function _getDepositRequestId(address) internal view override returns (uint256) { return current; }
    function _getRedeemRequestId(address) internal view override returns (uint256) { return current; }
    function _asyncMaxDeposit(address c) internal view override returns (uint256) { return _limit(true, c); }
    function _asyncMaxMint(address c) internal view override returns (uint256) { return _limit(true, c); }
    function _asyncMaxRedeem(address c) internal view override returns (uint256) { return _limit(false, c); }
    function _asyncMaxWithdraw(address c) internal view override returns (uint256) { return _limit(false, c); }
    function _depositShareOrigin() internal view override returns (address) {
        return escrow ? address(this) : address(0);
    }
    function _redeemShareDestination() internal view override returns (address) {
        return escrow ? address(this) : address(0);
    }
    function _totalClaimableDepositAssets() internal view override returns (uint256) {
        return escrow ? 0 : unclaimed[true];
    }
    function _totalClaimableDepositShares() internal view override returns (uint256) {
        return escrow ? 0 : unclaimed[true];
    }
    function _totalClaimableRedeemAssets() internal view override returns (uint256) { return unclaimed[false]; }
    function _totalClaimableRedeemShares() internal view override returns (uint256) { return unclaimed[false]; }
}
