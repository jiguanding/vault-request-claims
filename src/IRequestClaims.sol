// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

interface IDepositClaimById {
    function claimDeposit(uint256 requestId, uint256 assets, address receiver, address controller)
        external returns (uint256 shares);
}

interface IRedeemClaimById {
    function claimRedeem(uint256 requestId, uint256 shares, address receiver, address controller)
        external returns (uint256 assets);
}
