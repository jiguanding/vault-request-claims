// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

import {IDepositClaimById, IRedeemClaimById} from "./IRequestClaims.sol";

/// Integration sketch for a vault supporting both directions.
/// The host supplies normal settlement, policy checks, ERC-165 and reentrancy protection.
/// Do not inherit this contract alongside duplicate declarations of the base events.
abstract contract ClaimById is IDepositClaimById, IRedeemClaimById {
    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender,
        address indexed receiver,
        address indexed owner,
        uint256 assets,
        uint256 shares
    );

    error InvalidClaim();
    error UnauthorizedClaim();
    error InsufficientClaimable();
    error ZeroProceeds();

    function claimDeposit(
        uint256 requestId,
        uint256 assets,
        address receiver,
        address controller
    ) external virtual returns (uint256 shares) {
        shares = _execute(true, requestId, assets, receiver, controller);
        emit Deposit(controller, receiver, assets, shares);
        _afterSettlement(requestId);
    }

    function claimRedeem(
        uint256 requestId,
        uint256 shares,
        address receiver,
        address controller
    ) external virtual returns (uint256 assets) {
        assets = _execute(false, requestId, shares, receiver, controller);
        emit Withdraw(msg.sender, receiver, controller, assets, shares);
        _afterSettlement(requestId);
    }

    /// Optional receipt experiment used by some fixtures. The core adds no log.
    function _afterSettlement(uint256 requestId) internal virtual {}

    function _execute(
        bool depositSide,
        uint256 id,
        uint256 amount,
        address to,
        address controller
    ) private returns (uint256 output) {
        if (id == 0 || amount == 0 || to == address(0) || controller == address(0)) revert InvalidClaim();
        if (msg.sender != controller && !isOperator(controller, msg.sender)) revert UnauthorizedClaim();
        if (amount > _available(depositSide, id, controller)) revert InsufficientClaimable();
        output = _settle(depositSide, id, amount, to, controller);
        if (output == 0) revert ZeroProceeds();
    }

    function isOperator(address controller, address operator) public view virtual returns (bool);
    function _available(
        bool depositSide,
        uint256 id,
        address controller
    ) internal view virtual returns (uint256);

    /// Apply the host's limits, charge only this position before interacting, and deliver
    /// its proceeds. Return the actual output. The caller emits the settlement event.
    function _settle(
        bool depositSide,
        uint256 id,
        uint256 amount,
        address to,
        address controller
    ) internal virtual returns (uint256);
}
