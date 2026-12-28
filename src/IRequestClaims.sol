// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

interface IClaimRequestEvents {
    event ClaimRequestId(uint256 indexed requestId);
}

interface IDepositClaimById is IClaimRequestEvents {
    function claimDeposit(uint256 requestId, uint256 assets, address receiver, address controller)
        external returns (uint256 shares);
}

interface IRedeemClaimById is IClaimRequestEvents {
    function claimRedeem(uint256 requestId, uint256 shares, address receiver, address controller)
        external returns (uint256 assets);
}
