// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

import {IDepositClaimById, IRedeemClaimById} from "../../src/IRequestClaims.sol";

interface IGeneric {
    function claimableDepositRequest(uint256 id, address c) external view returns (uint256);
    function deposit(uint256 amount, address receiver, address controller) external returns (uint256);
}

/// Local contract controller. Test-only batch helpers for local fixtures.
contract Controller {
    address immutable owner = msg.sender;
    modifier onlyOwner() {
        require(msg.sender == owner);
        _;
    }

    function defaultDeposit(address vault, uint256 n, address to) external onlyOwner returns (uint256) {
        return IGeneric(vault).deposit(n, to, address(this));
    }

    error SecondFailed(bytes reason);

    // Deliberately fixed IDs and first input. Never add outputs from distinct tokens.
    function pair(
        address a,
        address b,
        address to,
        bool dep,
        uint256 amountB,
        bool keepFirst
    ) external onlyOwner returns (bool secondOK, uint256 outA, uint256 outB) {
        outA = dep
            ? IDepositClaimById(a).claimDeposit(7, 30, to, address(this))
            : IRedeemClaimById(a).claimRedeem(7, 30, to, address(this));

        bytes memory input = dep
            ? abi.encodeCall(IDepositClaimById.claimDeposit, (9, amountB, to, address(this)))
            : abi.encodeCall(IRedeemClaimById.claimRedeem, (9, amountB, to, address(this)));
        bytes memory result;
        (secondOK, result) = b.call(input);
        if (secondOK) outB = abi.decode(result, (uint256));
        else if (!keepFirst) revert SecondFailed(result);
    }

    function twice(
        address vault,
        address receiver,
        uint256 a,
        uint256 b,
        uint256 amount
    ) external onlyOwner returns (uint256) {
        IDepositClaimById v = IDepositClaimById(vault);
        uint256 first = v.claimDeposit(a, amount, receiver, address(this));
        return first + v.claimDeposit(b, amount, receiver, address(this));
    }

    // Read both balances after the first claim without adding logs to the receipt.
    function payTwo(
        address vault,
        address alice,
        address bob,
        uint256 firstId,
        uint256 secondId,
        uint256 amount
    ) external onlyOwner returns (uint256 firstLeft, uint256 secondLeft) {
        IDepositClaimById v = IDepositClaimById(vault);
        v.claimDeposit(firstId, amount, alice, address(this));
        firstLeft = IGeneric(vault).claimableDepositRequest(firstId, address(this));
        secondLeft = IGeneric(vault).claimableDepositRequest(secondId, address(this));
        v.claimDeposit(secondId, amount, bob, address(this));
    }

    function guarded(
        address vault,
        bool dep,
        uint256 id,
        uint256 n,
        address to,
        uint256 minimum
    ) external onlyOwner returns (uint256 out) {
        out = dep
            ? IDepositClaimById(vault).claimDeposit(id, n, to, address(this))
            : IRedeemClaimById(vault).claimRedeem(id, n, to, address(this));
        require(out >= minimum);
    }

    // What a wallet can already do if getter values are stable over the call.
    function checkedDefault(
        address vault,
        uint256 id,
        uint256 n,
        address to
    ) external onlyOwner returns (uint256 out) {
        IGeneric v = IGeneric(vault);
        uint256 beforeClaim = v.claimableDepositRequest(id, address(this));
        out = v.deposit(n, to, address(this));
        require(v.claimableDepositRequest(id, address(this)) + n == beforeClaim);
    }
}

// Fixture only. The child always catches B's failure and returns to this parent.
contract BatchEnvelope {
    address private immutable owner = msg.sender;
    Controller public immutable child = new Controller();

    error RevertedAfterReturn(bool secondOK, uint256 outA, uint256 outB);

    function run(
        address a,
        address b,
        address to,
        bool dep,
        bool undo
    ) external returns (bool secondOK, uint256 outA, uint256 outB) {
        require(msg.sender == owner);
        (secondOK, outA, outB) = child.pair(a, b, to, dep, 30, true);
        if (undo) revert RevertedAfterReturn(secondOK, outA, outB);
    }
}
