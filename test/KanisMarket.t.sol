// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {KanisMarket} from "../contracts/KanisMarket.sol";

interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function deal(address account, uint256 balance) external;
    function expectRevert(bytes4 selector) external;
    function prank(address caller) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8, bytes32, bytes32);
    function warp(uint256 timestamp) external;
}

contract BuyerWithoutReceive {
    function join(KanisMarket market, uint256 id) external payable {
        market.joinDeal{value: msg.value}(id);
    }

    function claim(KanisMarket market, uint256 id) external {
        market.claimCancelledRefund(id);
    }

    function withdraw(KanisMarket market, address payable recipient) external {
        market.withdrawPendingTo(recipient);
    }
}

contract KanisMarketTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    KanisMarket internal market;
    uint256 internal aliceKey = 0xA11CE;
    uint256 internal bobKey = 0xB0B;
    address internal alice;
    address internal bob;
    address internal merchant = address(0xCAFE);

    function assertEq(uint256 actual, uint256 expected) internal pure {
        require(actual == expected, "values differ");
    }

    function setUp() public {
        market = new KanisMarket();
        alice = vm.addr(aliceKey);
        bob = vm.addr(bobKey);
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);
        vm.deal(merchant, 10 ether);
    }

    function _create() internal returns (uint256 id) {
        id = market.createDeal(1 ether, 0.1 ether, 2, 10, 100, 100);
    }

    function _openAuction(uint256 id) internal {
        vm.prank(alice);
        market.joinDeal{value: 1 ether}(id);
        vm.prank(bob);
        market.joinDeal{value: 1 ether}(id);
        market.startAuction(id);
    }

    function testJoinUsesShardCountersAndAuctionSettles() public {
        uint256 id = _create();
        _openAuction(id);
        KanisMarket.Deal memory deal = market.getDeal(id);
        assertEq(deal.lockedBuyers, 2);
        assertEq(market.shardCounts(id, uint8(uint160(alice) % 16)), 1);
        vm.prank(merchant);
        market.bidLower{value: 0.27 ether}(id, 0.9 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);
        deal = market.getDeal(id);
        assertEq(uint8(deal.status), uint8(KanisMarket.Status.SETTLED));
    }

    function testVoucherRedeemReturnsRebateAndPaysMerchant() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);

        uint256 beforeMerchant = merchant.balance;
        bytes32 digest = market.voucherDigest(id, alice, 7);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, digest);
        vm.prank(merchant);
        market.redeemVoucher(id, alice, 7, abi.encodePacked(r, s, v));
        assertEq(merchant.balance, beforeMerchant + 0.8 ether);
        assertEq(alice.balance, 10 ether - 1 ether + 0.2 ether);
        KanisMarket.BuyerPosition memory position = market.getPosition(id, alice);
        require(position.redeemed, "voucher unspent");
    }

    function testDefaultRefundDistributesWinningBondToRemainingBuyer() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);

        bytes32 digest = market.voucherDigest(id, alice, 9);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, digest);
        vm.prank(merchant);
        market.redeemVoucher(id, alice, 9, abi.encodePacked(r, s, v));
        uint256 beforeBob = bob.balance;
        vm.warp(block.timestamp + 101);
        vm.prank(bob);
        market.claimDefaultRefund(id);
        assertEq(bob.balance, beforeBob + 1 ether + 0.12 ether);
        KanisMarket.Deal memory deal = market.getDeal(id);
        assertEq(deal.bondDistributed, 0.12 ether);
    }

    function testRedeemIsClosedOnceDefaultWindowStarts() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);
        vm.warp(block.timestamp + 101);
        bytes32 digest = market.voucherDigest(id, alice, 10);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, digest);
        vm.prank(merchant);
        vm.expectRevert(KanisMarket.Unauthorized.selector);
        market.redeemVoucher(id, alice, 10, abi.encodePacked(r, s, v));
    }

    function testOutbidBondIsPullWithdrawable() public {
        uint256 id = _create();
        _openAuction(id);
        address second = address(0xBEEF);
        vm.deal(second, 2 ether);
        vm.prank(merchant);
        market.bidLower{value: 0.27 ether}(id, 0.9 ether);
        vm.prank(second);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        uint256 before = merchant.balance;
        vm.prank(merchant);
        market.withdrawPending();
        assertEq(merchant.balance, before + 0.27 ether);
    }

    function testExpiredOpenDealCanBeCancelledAndRefunded() public {
        uint256 id = _create();
        vm.prank(alice);
        market.joinDeal{value: 1 ether}(id);
        vm.warp(block.timestamp + 101);
        market.cancelExpiredDeal(id);
        uint256 before = alice.balance;
        vm.prank(alice);
        market.claimCancelledRefund(id);
        assertEq(alice.balance, before + 1 ether);
    }

    function testQualifiedPoolCanStartAfterJoinDeadline() public {
        uint256 id = _create();
        vm.prank(alice);
        market.joinDeal{value: 1 ether}(id);
        vm.prank(bob);
        market.joinDeal{value: 1 ether}(id);
        vm.warp(block.timestamp + 101);
        market.startAuction(id);
        KanisMarket.Deal memory deal = market.getDeal(id);
        assertEq(uint8(deal.status), uint8(KanisMarket.Status.AUCTION));
    }

    function testDefaultRefundDoesNotDoublePayClaimedRebate() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);
        vm.prank(bob);
        market.claimRebate(id);
        uint256 beforeBob = bob.balance;
        vm.warp(block.timestamp + 101);
        vm.prank(bob);
        market.claimDefaultRefund(id);
        assertEq(bob.balance, beforeBob + 0.8 ether + 0.12 ether);
    }

    function testMerchantCanRecoverRedeemedShareBeforeDefaultClaim() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);
        bytes32 digest = market.voucherDigest(id, alice, 9);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, digest);
        vm.prank(merchant);
        market.redeemVoucher(id, alice, 9, abi.encodePacked(r, s, v));
        vm.warp(block.timestamp + 101);
        uint256 beforeMerchant = merchant.balance;
        vm.prank(merchant);
        market.withdrawWinnerBond(id);
        assertEq(merchant.balance, beforeMerchant + 0.12 ether);
        vm.prank(bob);
        market.claimDefaultRefund(id);
        vm.prank(bob);
        vm.expectRevert(KanisMarket.NothingToClaim.selector);
        market.claimRebate(id);
        assertEq(address(market).balance, 0);
    }

    function testVoucherCannotBeReplayed() public {
        uint256 id = _create();
        _openAuction(id);
        vm.prank(merchant);
        market.bidLower{value: 0.24 ether}(id, 0.8 ether);
        vm.warp(block.timestamp + 11);
        market.finalizeAuction(id);
        bytes32 digest = market.voucherDigest(id, alice, 7);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(aliceKey, digest);
        bytes memory signature = abi.encodePacked(r, s, v);
        vm.prank(merchant);
        market.redeemVoucher(id, alice, 7, signature);
        vm.prank(merchant);
        vm.expectRevert(KanisMarket.Unauthorized.selector);
        market.redeemVoucher(id, alice, 7, signature);
    }

    function testRefundCanBeRedirectedIfBuyerDoesNotAcceptNativeTransfer() public {
        uint256 id = _create();
        BuyerWithoutReceive buyer = new BuyerWithoutReceive();
        vm.deal(address(this), 1 ether);
        buyer.join{value: 1 ether}(market, id);
        vm.warp(block.timestamp + 101);
        market.cancelExpiredDeal(id);
        buyer.claim(market, id);
        assertEq(market.pendingWithdrawals(address(buyer)), 1 ether);
        uint256 previous = alice.balance;
        buyer.withdraw(market, payable(alice));
        assertEq(alice.balance, previous + 1 ether);
        assertEq(market.pendingWithdrawals(address(buyer)), 0);
    }
}
