// SPDX-License-Identifier: CC0-1.0
pragma solidity 0.8.39;

// Copy to review/ in the pinned checkout. See README.md in this example.
import {HousePoolAsyncTestBase} from "../packages/perps/test/perps/shared/HousePoolTestBase.sol";
import {TrancheVault} from "@plether/perps/TrancheVault.sol";
import {Vm} from "forge-std/Vm.sol";

contract ClaimRoutesTest is HousePoolAsyncTestBase {

    address private constant C = address(0xA11CE);
    uint256 private constant LOT = 100e6;
    uint256 private constant TAKE = 30e6;

    function _initialJuniorDeposit() internal pure override returns (uint256) {
        return 0;
    }

    function _initialSeniorDeposit() internal pure override returns (uint256) {
        return 0;
    }

    function _twoReady() private returns (uint256 head, uint256 later) {
        head = _requestAsyncDeposit(juniorVault, C, LOT);
        _settleAsyncRequest(head, true);
        later = _requestAsyncDeposit(juniorVault, C, LOT);
        _settleAsyncRequest(later, true);
        assertGt(later, head);
        _remaining(head, later, LOT, LOT);
    }

    function _remaining(
        uint256 head,
        uint256 later,
        uint256 a,
        uint256 b
    ) private view {
        assertEq(juniorVault.controllerDepositHead(C), head);
        assertEq(juniorVault.claimableDepositRequest(head, C), a);
        assertEq(juniorVault.claimableDepositRequest(later, C), b);
    }

    function test_depositUsesHead() public {
        (uint256 head, uint256 later) = _twoReady();
        vm.prank(C);
        uint256 paid = juniorVault.deposit(TAKE, C, C);
        assertGt(paid, 0);
        _remaining(head, later, LOT - TAKE, LOT);
    }

    function test_mintUsesHead() public {
        (uint256 head, uint256 later) = _twoReady();
        uint256 shares = juniorVault.claimableDepositShares(head, C) / 2;
        vm.prank(C);
        uint256 spent = juniorVault.mint(shares, C, C);
        assertGt(spent, 0);
        assertLt(spent, LOT);
        _remaining(head, later, LOT - spent, LOT);
    }

    function test_receiverMustBeController() public {
        (uint256 head, uint256 later) = _twoReady();
        vm.expectRevert(TrancheVault.TrancheVault__ReceiverNotController.selector);
        vm.prank(C);
        juniorVault.claimDeposit(later, TAKE, address(0xB0B), C);
        _remaining(head, later, LOT, LOT);
    }

    function test_shortLaterEpochCannotBorrowFromHead() public {
        (uint256 head, uint256 later) = _twoReady();
        uint256 left = 10e6;
        vm.prank(C);
        juniorVault.claimDeposit(later, LOT - left, C, C);
        _remaining(head, later, LOT, left);
        uint256 beforeShares = juniorVault.balanceOf(C);
        uint256 due = juniorVault.claimableDepositShares(later, C);
        assertGt(due, 0);

        vm.expectRevert(abi.encodeWithSignature(
            "ERC4626ExceededMaxDeposit(address,uint256,uint256)", C, TAKE, left
        ));
        vm.prank(C);
        juniorVault.claimDeposit(later, TAKE, C, C);
        _remaining(head, later, LOT, left);
        assertEq(juniorVault.balanceOf(C), beforeShares);
        assertEq(juniorVault.claimableDepositShares(later, C), due);

        vm.prank(C);
        assertEq(juniorVault.claimDeposit(later, left, C, C), due);
        _remaining(head, later, LOT, 0);
        assertEq(juniorVault.balanceOf(C) - beforeShares, due);
    }

    function test_exactThenRemainderOnLaterEpoch() public {
        (uint256 head, uint256 later) = _twoReady();
        uint256 beforeShares = juniorVault.balanceOf(C);
        vm.recordLogs();
        vm.prank(C);
        uint256 first = juniorVault.claimDeposit(later, TAKE, C, C);
        _remaining(head, later, LOT, LOT - TAKE);
        vm.prank(C);
        uint256 second = juniorVault.claimDepositShares(later);
        _remaining(head, later, LOT, 0);
        assertGt(first, 0);
        assertGt(second, 0);
        assertEq(juniorVault.balanceOf(C) - beforeShares, first + second);
        _checkStreams(vm.getRecordedLogs(), later, first, second);
    }

    // Each stream independently describes both credits. Never pair by proximity or deduplicate by ID.
    function _checkStreams(
        Vm.Log[] memory logs,
        uint256 epoch,
        uint256 first,
        uint256 second
    ) private view {
        bytes32 basic = keccak256("DepositSharesClaimed(address,uint256,uint256,uint256)");
        bytes32 detailed = keccak256("AsyncDepositSharesClaimed(address,address,uint256,uint256,uint256)");
        uint256[2] memory seen;
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory e = logs[i];
            if (e.emitter != address(juniorVault) || e.topics.length == 0) {
                continue;
            }
            if (e.topics[0] != basic && e.topics[0] != detailed) {
                continue;
            }
            uint256 stream = e.topics[0] == basic ? 0 : 1;
            assertEq(e.topics.length, 3 + stream);
            assertEq(e.topics[1], bytes32(uint256(uint160(C))));
            if (stream == 1) {
                assertEq(e.topics[2], bytes32(uint256(uint160(C))));
            }
            assertEq(uint256(e.topics[2 + stream]), epoch);
            (uint256 assets, uint256 shares) = abi.decode(e.data, (uint256, uint256));
            assertEq(assets, seen[stream] == 0 ? TAKE : LOT - TAKE);
            assertEq(shares, seen[stream] == 0 ? first : second);
            ++seen[stream];
        }
        assertEq(seen[0], 2);
        assertEq(seen[1], 2);
    }

}
