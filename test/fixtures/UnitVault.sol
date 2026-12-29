// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ClaimById} from "../../src/ClaimById.sol";
import {IDepositClaimById, IRedeemClaimById} from "../../src/IRequestClaims.sol";

// This entire file is a local integration example. Never accept real tokens.
// A closed pair of vanilla tokens lets the example avoid arbitrary callbacks.
contract UnitAsset is ERC20("Local units", "UNIT") {
    function faucet(uint256 n) external {
        _mint(msg.sender, n);
    }
}

/// One asset per share. Each new request receives a unique nonzero ID. The test driver
/// explicitly moves some or all units out of Pending. The default path spends oldest first.
/// Scanning the request history on the default path is only suitable for tiny test histories.
contract UnitVault is ERC20("Local shares", "SHARE"), ClaimById {
    event ClaimRequestId(uint256 indexed requestId);
    function _afterSettlement(uint256 requestId) internal override {
        emit ClaimRequestId(requestId);
    }

    UnitAsset public immutable asset = new UnitAsset();
    uint256 private nextId = 1;
    struct Position {
        uint256 pending;
        uint256 ready;
    }
    struct Book {
        mapping(uint256 => Position) positions;
        uint256[] ids;
        uint256 totalReady;
    }
    mapping(bool => mapping(address => Book)) private books;
    mapping(address => mapping(address => bool)) private operators;

    event DepositRequest(
        address indexed controller,
        address indexed owner,
        uint256 indexed requestId,
        address sender,
        uint256 assets
    );
    event RedeemRequest(
        address indexed controller,
        address indexed owner,
        uint256 indexed requestId,
        address sender,
        uint256 shares
    );
    event OperatorSet(address indexed controller, address indexed operator, bool approved);

    function share() external view returns (address) {
        return address(this);
    }
    function totalAssets() external view returns (uint256) {
        return asset.balanceOf(address(this));
    }
    function convertToAssets(uint256 n) external pure returns (uint256) {
        return n;
    }
    function convertToShares(uint256 n) external pure returns (uint256) {
        return n;
    }
    function previewMint(uint256) external pure returns (uint256) {
        revert();
    }
    function previewDeposit(uint256) external pure returns (uint256) {
        revert();
    }
    function previewWithdraw(uint256) external pure returns (uint256) {
        revert();
    }
    function previewRedeem(uint256) external pure returns (uint256) {
        revert();
    }
    function supportsInterface(bytes4 x) external pure returns (bool) {
        return
            x == 0x01ffc9a7 ||
            x == 0xe3bc4e65 ||
            x == 0x2f0a18c5 ||
            x == 0xce3bbe50 ||
            x == 0x620ee8e4 ||
            x == type(IDepositClaimById).interfaceId ||
            x == type(IRedeemClaimById).interfaceId;
    }
    function isOperator(address c, address who) public view override returns (bool) {
        return operators[c][who];
    }
    function setOperator(address who, bool approved) external returns (bool) {
        operators[msg.sender][who] = approved;
        emit OperatorSet(msg.sender, who, approved);
        return true;
    }
    function pendingDepositRequest(uint256 id, address c) external view returns (uint256) {
        return books[true][c].positions[id].pending;
    }
    function pendingRedeemRequest(uint256 id, address c) external view returns (uint256) {
        return books[false][c].positions[id].pending;
    }
    function claimableDepositRequest(uint256 id, address c) external view returns (uint256) {
        return _available(true, id, c);
    }
    function claimableRedeemRequest(uint256 id, address c) external view returns (uint256) {
        return _available(false, id, c);
    }
    function _available(bool dep, uint256 id, address c) internal view override returns (uint256) {
        return books[dep][c].positions[id].ready;
    }
    function maxDeposit(address c) external view returns (uint256) {
        return books[true][c].totalReady;
    }
    function maxMint(address c) external view returns (uint256) {
        return books[true][c].totalReady;
    }
    function maxRedeem(address c) external view returns (uint256) {
        return books[false][c].totalReady;
    }
    function maxWithdraw(address c) external view returns (uint256) {
        return books[false][c].totalReady;
    }

    function _open(bool dep, uint256 n, address c) private returns (uint256 id) {
        require(c != address(0) && n > 0);
        id = nextId++;
        Book storage b = books[dep][c];
        b.ids.push(id);
        b.positions[id].pending = n;
    }
    function requestDeposit(
        uint256 assets,
        address controller,
        address owner
    ) external returns (uint256 id) {
        require(msg.sender == owner || isOperator(owner, msg.sender));
        require(asset.transferFrom(owner, address(this), assets));
        id = _open(true, assets, controller);
        emit DepositRequest(controller, owner, id, msg.sender, assets);
    }
    function requestRedeem(
        uint256 shares,
        address controller,
        address owner
    ) external returns (uint256 id) {
        if (msg.sender != owner && !isOperator(owner, msg.sender)) {
            _spendAllowance(owner, msg.sender, shares);
        }
        _transfer(owner, address(this), shares);
        id = _open(false, shares, controller);
        emit RedeemRequest(controller, owner, id, msg.sender, shares);
    }

    // Test driver only. No pricing or real-world funding decision is involved.
    function release(bool dep, uint256 id, address c, uint256 n) external {
        Book storage b = books[dep][c];
        b.positions[id].pending -= n;
        b.positions[id].ready += n;
        b.totalReady += n;
    }

    function _settle(
        bool dep,
        uint256 id,
        uint256 n,
        address to,
        address c
    ) internal override returns (uint256) {
        Book storage b = books[dep][c];
        b.positions[id].ready -= n;
        b.totalReady -= n;
        _deliver(dep, n, to);
        return n;
    }
    function _deliver(bool dep, uint256 n, address to) private {
        if (dep) {
            _mint(to, n);
        } else {
            _burn(address(this), n);
            require(asset.transfer(to, n));
        }
    }
    function _defaultClaim(bool dep, uint256 n, address to, address c) private returns (uint256) {
        require(msg.sender == c || isOperator(c, msg.sender));
        Book storage b = books[dep][c];
        b.totalReady -= n;
        uint256 left = n;
        for (uint256 i; left > 0; ++i) {
            Position storage p = b.positions[b.ids[i]];
            uint256 take = left < p.ready ? left : p.ready;
            p.ready -= take;
            left -= take;
        }
        _deliver(dep, n, to);
        if (dep) emit Deposit(c, to, n, n);
        else emit Withdraw(msg.sender, to, c, n, n);
        return n;
    }
    function deposit(uint256 n, address to) external returns (uint256) {
        return _defaultClaim(true, n, to, msg.sender);
    }
    function deposit(uint256 n, address to, address c) external returns (uint256) {
        return _defaultClaim(true, n, to, c);
    }
    function mint(uint256 n, address to) external returns (uint256) {
        return _defaultClaim(true, n, to, msg.sender);
    }
    function mint(uint256 n, address to, address c) external returns (uint256) {
        return _defaultClaim(true, n, to, c);
    }
    function withdraw(uint256 n, address to, address c) external returns (uint256) {
        return _defaultClaim(false, n, to, c);
    }
    function redeem(uint256 n, address to, address c) external returns (uint256) {
        return _defaultClaim(false, n, to, c);
    }
}
