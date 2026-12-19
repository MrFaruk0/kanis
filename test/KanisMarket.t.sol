// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {KanisMarket} from "../contracts/KanisMarket.sol";

interface Vm {
    function addr(uint256 key) external returns (address);
    function deal(address target, uint256 balance) external;
    function prank(address caller) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function sign(uint256 key, bytes32 digest) external returns (uint8, bytes32, bytes32);
}

contract RejectPayment {
    function join(KanisMarket market, uint256 id) external payable {
        market.join{value: msg.value}(id);
    }

    function pull(KanisMarket market, address payable recipient) external {
        market.withdraw(recipient);
    }
}

contract KanisMarketTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant BUYER_KEY = 101;
    address private constant SECOND = address(0xD2);
    address private constant SELLER = address(0xE3);
    address private constant OTHER = address(0xF4);

    KanisMarket private market;
    address private buyer;
    uint256 private id;

    function setUp() external {
        market = new KanisMarket();
        buyer = vm.addr(BUYER_KEY);
        vm.deal(buyer, 100_000);
        vm.deal(SECOND, 100_000);
        vm.deal(SELLER, 100_000);
        vm.deal(OTHER, 100_000);
        vm.deal(address(this), 100_000);
        id = market.createDeal(KanisMarket.Terms(1000, 20, 2, 60, 20, 100));
    }

    function testJoinsUseShardsAndRejectDuplicates() external {
        _join(buyer);
        uint32[16] memory shards = market.getShards(id);
        require(shards[uint160(buyer) % 16] == 1, "wrong shard");
        vm.expectRevert(KanisMarket.Unavailable.selector);
        vm.prank(buyer);
        market.join{value: 1000}(id);
    }

    function testBidUsesGroupBondAndCreditsOutbidMerchant() external {
        _openAuction();
        vm.expectRevert(KanisMarket.InvalidAmount.selector);
        _bid(SELLER, 900, 135);
        _bid(SELLER, 900, 270);
        _bid(OTHER, 710, 212);
        require(market.credit(SELLER) == 270, "wrong seller credit");
        uint256 before = SELLER.balance;
        vm.prank(SELLER);
        market.withdraw(payable(SELLER));
        require(SELLER.balance == before + 270, "lost credit");
    }

    function testSignedVoucherPaysOnceAndIncludesUnclaimedRebate() external {
        _settle();
        uint256 buyerBefore = buyer.balance;
        uint256 sellerBefore = SELLER.balance;
        bytes memory signature = _signature(0);
        vm.prank(SELLER);
        market.redeem(id, buyer, 0, signature);
        require(buyer.balance == buyerBefore + 290, "missing rebate");
        require(SELLER.balance == sellerBefore + 710, "missing proceeds");
        vm.expectRevert(KanisMarket.InvalidVoucher.selector);
        vm.prank(SELLER);
        market.redeem(id, buyer, 0, signature);
    }

    function testCannotRedeemMismatchedVoucher() external {
        _settle();
        bytes memory signature = _signature(0);
        vm.expectRevert(KanisMarket.InvalidVoucher.selector);
        vm.prank(SELLER);
        market.redeem(id, buyer, 1, signature);
    }

    function testDefaultSubtractsPaidRebateAndReturnsOnlyUndeliveredBond() external {
        _settle();
        vm.prank(SECOND);
        market.rebate(id);
        bytes memory signature = _signature(0);
        vm.prank(SELLER);
        market.redeem(id, buyer, 0, signature);
        vm.warp(market.getDeal(id).deliverUntil + 1);

        uint256 sellerBefore = SELLER.balance;
        vm.prank(SELLER);
        market.releaseBond(id);
        require(SELLER.balance == sellerBefore + 106, "wrong earned bond");

        uint256 buyerBefore = SECOND.balance;
        vm.prank(SECOND);
        market.refund(id);
        require(SECOND.balance == buyerBefore + 710 + 106, "wrong default refund");
        require(address(market).balance == 0, "stranded escrow");
    }

    function testMissedThresholdRefundsDeposit() external {
        _join(buyer);
        vm.warp(market.getDeal(id).joinUntil + 1);
        market.cancel(id);
        vm.prank(buyer);
        market.refund(id);
        require(buyer.balance == 100_000, "incorrect refund");
    }

    function testQualifiedPoolCanStartAfterJoinDeadline() external {
        _join(buyer);
        _join(SECOND);
        vm.warp(market.getDeal(id).joinUntil + 1);
        vm.prank(OTHER);
        market.start(id);
        require(market.getDeal(id).phase == KanisMarket.Phase.Auction, "auction did not start");
    }

    function testRejectedPayoutCanBeWithdrawnToAnotherAddress() external {
        RejectPayment wallet = new RejectPayment();
        wallet.join{value: 1000}(market, id);
        _join(buyer);
        market.start(id);
        vm.warp(market.getDeal(id).bidUntil + 1);
        market.close(id);
        vm.prank(address(wallet));
        market.refund(id);
        require(market.credit(address(wallet)) == 1000, "missing fallback credit");
        uint256 before = buyer.balance;
        wallet.pull(market, payable(buyer));
        require(buyer.balance == before + 1000, "withdraw did not pay recipient");
    }

    function _signature(uint256 nonce) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(BUYER_KEY, market.voucherDigest(id, buyer, nonce));
        return abi.encodePacked(r, s, v);
    }

    function _join(address account) private {
        vm.prank(account);
        market.join{value: 1000}(id);
    }

    function _bid(address account, uint128 price, uint256 bond) private {
        vm.prank(account);
        market.bid{value: bond}(id, price);
    }

    function _openAuction() private {
        _join(buyer);
        _join(SECOND);
        market.start(id);
    }

    function _settle() private {
        _openAuction();
        _bid(SELLER, 710, 212);
        vm.warp(market.getDeal(id).bidUntil + 1);
        market.close(id);
    }
}
