// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Kaniş Market
/// @notice A native-MON group purchase escrow with a reverse auction and signed vouchers.
/// @dev Buyers write only their position and one of sixteen shard counters during joining.
contract KanisMarket is EIP712("KanisMarket", "1"), ReentrancyGuard {
    using ECDSA for bytes32;

    uint8 public constant SHARD_COUNT = 16;
    uint16 public constant BOND_BPS = 1_500; // 15% of the bid price
    bytes32 public constant VOUCHER_TYPEHASH = keccak256("Voucher(uint256 dealId,address buyer,uint256 nonce)");

    enum Status { OPEN, AUCTION, SETTLED, CANCELLED }

    struct Deal {
        address creator;
        uint256 maxUnitPrice;
        uint256 minBidStep;
        uint32 minBuyers;
        uint32 auctionDuration;
        uint32 joinDuration;
        uint32 redeemDuration;
        uint64 joinDeadline;
        uint64 auctionEnd;
        uint64 redeemDeadline;
        uint32 lockedBuyers;
        uint32 redeemedCount;
        uint32 defaultClaimedCount;
        uint256 bondDistributed;
        address winningMerchant;
        uint256 winningPrice;
        uint256 winningBond;
        uint32 bidCount;
        bool winnerBondWithdrawn;
        Status status;
    }

    struct BuyerPosition {
        uint256 deposited;
        bool rebateClaimed;
        bool redeemed;
        bool defaultClaimed;
        bool cancelledRefundClaimed;
    }

    uint256 private _dealCount;
    mapping(uint256 => Deal) public deals;
    mapping(uint256 => mapping(address => BuyerPosition)) public positions;
    mapping(uint256 => mapping(uint8 => uint32)) public shardCounts;
    mapping(address => uint256) public pendingWithdrawals;

    event DealCreated(uint256 indexed dealId, address indexed creator, uint256 maxUnitPrice, uint32 minBuyers);
    event BuyerJoined(uint256 indexed dealId, address indexed buyer, uint8 indexed shard, uint256 amount);
    event AuctionStarted(uint256 indexed dealId, uint32 buyerCount, uint64 auctionEnd);
    event ReverseBidPlaced(uint256 indexed dealId, address indexed merchant, uint256 unitPrice, uint256 bond);
    event AuctionFinalized(uint256 indexed dealId, Status status, address indexed winner, uint256 winningPrice);
    event VoucherRedeemed(uint256 indexed dealId, address indexed buyer, address indexed merchant, uint256 price);
    event RebateClaimed(uint256 indexed dealId, address indexed buyer, uint256 amount);
    event DefaultRefundClaimed(uint256 indexed dealId, address indexed buyer, uint256 refund, uint256 bondShare);
    event CancelledRefundClaimed(uint256 indexed dealId, address indexed buyer, uint256 amount);
    event PendingWithdrawn(address indexed account, uint256 amount);
    event WinnerBondWithdrawn(uint256 indexed dealId, address indexed merchant, uint256 amount);

    error UnknownDeal();
    error WrongStatus();
    error InvalidParameter();
    error Unauthorized();
    error AlreadyJoined();
    error NotJoined();
    error WrongValue();
    error TooEarly();
    error TooFewBuyers();
    error PriceNotLowerEnough();
    error InvalidSignature();
    error AlreadyClaimed();
    error NothingToClaim();
    error TransferFailed();

    modifier existing(uint256 dealId) {
        if (dealId == 0 || dealId > _dealCount) revert UnknownDeal();
        _;
    }

    function dealCount() external view returns (uint256) { return _dealCount; }

    function getDeal(uint256 dealId) external view existing(dealId) returns (Deal memory) {
        return deals[dealId];
    }

    function getShardCount(uint256 dealId, uint8 shard) external view existing(dealId) returns (uint32) {
        if (shard >= SHARD_COUNT) revert InvalidParameter();
        return shardCounts[dealId][shard];
    }

    function getPosition(uint256 dealId, address buyer) external view existing(dealId) returns (BuyerPosition memory) {
        return positions[dealId][buyer];
    }

    function createDeal(
        uint256 maxUnitPrice,
        uint256 minBidStep,
        uint32 minBuyers,
        uint32 auctionDuration,
        uint32 joinDuration,
        uint32 redeemDuration
    ) external returns (uint256 dealId) {
        if (maxUnitPrice > type(uint128).max || minBidStep == 0 || minBidStep >= maxUnitPrice
            || _bondFor(maxUnitPrice - minBidStep) == 0 || minBuyers == 0
            || auctionDuration == 0 || joinDuration == 0 || redeemDuration == 0) {
            revert InvalidParameter();
        }
        dealId = ++_dealCount;
        Deal storage d = deals[dealId];
        d.creator = msg.sender;
        d.maxUnitPrice = maxUnitPrice;
        d.minBidStep = minBidStep;
        d.minBuyers = minBuyers;
        d.auctionDuration = auctionDuration;
        d.joinDuration = joinDuration;
        d.redeemDuration = redeemDuration;
        d.joinDeadline = uint64(block.timestamp + joinDuration);
        d.status = Status.OPEN;
        emit DealCreated(dealId, msg.sender, maxUnitPrice, minBuyers);
    }

    function joinDeal(uint256 dealId) external payable existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.OPEN || block.timestamp > d.joinDeadline) revert WrongStatus();
        BuyerPosition storage p = positions[dealId][msg.sender];
        if (p.deposited != 0) revert AlreadyJoined();
        if (msg.value != d.maxUnitPrice) revert WrongValue();
        uint8 shard = uint8(uint160(msg.sender) % SHARD_COUNT);
        p.deposited = msg.value;
        shardCounts[dealId][shard] += 1;
        emit BuyerJoined(dealId, msg.sender, shard, msg.value);
    }

    function startAuction(uint256 dealId) external existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.OPEN) revert WrongStatus();
        if (block.timestamp <= d.joinDeadline && msg.sender != d.creator) revert Unauthorized();
        uint32 total;
        for (uint8 i; i < SHARD_COUNT; ++i) total += shardCounts[dealId][i];
        if (total < d.minBuyers) revert TooFewBuyers();
        d.lockedBuyers = total;
        d.auctionEnd = uint64(block.timestamp + d.auctionDuration);
        d.status = Status.AUCTION;
        emit AuctionStarted(dealId, total, d.auctionEnd);
    }

    function cancelExpiredDeal(uint256 dealId) external existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.OPEN || block.timestamp <= d.joinDeadline) revert WrongStatus();
        uint32 total;
        for (uint8 i; i < SHARD_COUNT; ++i) total += shardCounts[dealId][i];
        if (total >= d.minBuyers) revert WrongStatus();
        d.status = Status.CANCELLED;
        emit AuctionFinalized(dealId, Status.CANCELLED, address(0), 0);
    }

    function bidLower(uint256 dealId, uint256 newUnitPrice) external payable existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.AUCTION || block.timestamp > d.auctionEnd) revert WrongStatus();
        uint256 current = d.bidCount == 0 ? d.maxUnitPrice : d.winningPrice;
        if (newUnitPrice == 0 || newUnitPrice > current || current - newUnitPrice < d.minBidStep) revert PriceNotLowerEnough();
        uint256 bond = _bondFor(newUnitPrice) * d.lockedBuyers;
        if (bond == 0 || msg.value != bond) revert WrongValue();
        if (msg.sender == d.winningMerchant) revert Unauthorized();
        if (d.winningMerchant != address(0)) pendingWithdrawals[d.winningMerchant] += d.winningBond;
        d.winningMerchant = msg.sender;
        d.winningPrice = newUnitPrice;
        d.winningBond = bond;
        d.bidCount += 1;
        emit ReverseBidPlaced(dealId, msg.sender, newUnitPrice, bond);
    }

    function finalizeAuction(uint256 dealId) external existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.AUCTION || block.timestamp <= d.auctionEnd) revert TooEarly();
        if (d.winningMerchant == address(0)) {
            d.status = Status.CANCELLED;
            emit AuctionFinalized(dealId, Status.CANCELLED, address(0), 0);
        } else {
            d.status = Status.SETTLED;
            d.redeemDeadline = uint64(block.timestamp + d.redeemDuration);
            emit AuctionFinalized(dealId, Status.SETTLED, d.winningMerchant, d.winningPrice);
        }
    }

    function claimRebate(uint256 dealId) external nonReentrant existing(dealId) {
        Deal storage d = deals[dealId];
        BuyerPosition storage p = positions[dealId][msg.sender];
        if (d.status != Status.SETTLED || p.deposited == 0 || p.rebateClaimed || p.redeemed || p.defaultClaimed) {
            revert NothingToClaim();
        }
        uint256 amount = d.maxUnitPrice - d.winningPrice;
        p.rebateClaimed = true;
        _payOrCredit(msg.sender, amount);
        emit RebateClaimed(dealId, msg.sender, amount);
    }

    function redeemVoucher(uint256 dealId, address buyer, uint256 nonce, bytes calldata signature)
        external nonReentrant existing(dealId)
    {
        Deal storage d = deals[dealId];
        BuyerPosition storage p = positions[dealId][buyer];
        if (d.status != Status.SETTLED || block.timestamp > d.redeemDeadline || msg.sender != d.winningMerchant || p.deposited == 0 || p.redeemed || p.defaultClaimed) revert Unauthorized();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(VOUCHER_TYPEHASH, dealId, buyer, nonce)));
        if (digest.recover(signature) != buyer) revert InvalidSignature();
        p.redeemed = true;
        d.redeemedCount += 1;
        uint256 rebate = p.rebateClaimed ? 0 : d.maxUnitPrice - d.winningPrice;
        if (rebate != 0) p.rebateClaimed = true;
        _payOrCredit(d.winningMerchant, d.winningPrice);
        if (rebate != 0) _payOrCredit(buyer, rebate);
        emit VoucherRedeemed(dealId, buyer, d.winningMerchant, d.winningPrice);
    }

    function claimCancelledRefund(uint256 dealId) external nonReentrant existing(dealId) {
        Deal storage d = deals[dealId];
        BuyerPosition storage p = positions[dealId][msg.sender];
        if (d.status != Status.CANCELLED || p.deposited == 0 || p.cancelledRefundClaimed) revert NothingToClaim();
        p.cancelledRefundClaimed = true;
        _payOrCredit(msg.sender, p.deposited);
        emit CancelledRefundClaimed(dealId, msg.sender, p.deposited);
    }

    function claimDefaultRefund(uint256 dealId) external nonReentrant existing(dealId) {
        Deal storage d = deals[dealId];
        BuyerPosition storage p = positions[dealId][msg.sender];
        if (d.status != Status.SETTLED || block.timestamp <= d.redeemDeadline || p.deposited == 0 || p.redeemed || p.defaultClaimed) revert NothingToClaim();
        // Each unredeemed buyer can claim its original slice of the group bond.
        uint256 bondShare = d.winningBond / d.lockedBuyers;
        uint256 rebateAlreadyPaid = p.rebateClaimed ? d.maxUnitPrice - d.winningPrice : 0;
        uint256 refund = p.deposited - rebateAlreadyPaid;
        p.defaultClaimed = true;
        d.defaultClaimedCount += 1;
        d.bondDistributed += bondShare;
        _payOrCredit(msg.sender, refund + bondShare);
        emit DefaultRefundClaimed(dealId, msg.sender, refund, bondShare);
    }

    function withdrawWinnerBond(uint256 dealId) external nonReentrant existing(dealId) {
        Deal storage d = deals[dealId];
        if (d.status != Status.SETTLED || msg.sender != d.winningMerchant) revert Unauthorized();
        if (d.winnerBondWithdrawn || d.redeemedCount == 0) revert NothingToClaim();
        if (d.redeemedCount < d.lockedBuyers && block.timestamp <= d.redeemDeadline) revert TooEarly();
        // Leave every unused voucher's slice available regardless of claim order.
        uint256 amount = d.winningBond / d.lockedBuyers * d.redeemedCount;
        d.winnerBondWithdrawn = true;
        _payOrCredit(msg.sender, amount);
        emit WinnerBondWithdrawn(dealId, msg.sender, amount);
    }

    function withdrawPending() external nonReentrant {
        _withdrawPending(payable(msg.sender));
    }

    function withdrawPendingTo(address payable recipient) external nonReentrant {
        if (recipient == address(0) || recipient == address(this)) revert InvalidParameter();
        _withdrawPending(recipient);
    }

    function _withdrawPending(address payable recipient) internal {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToClaim();
        pendingWithdrawals[msg.sender] = 0;
        _pay(recipient, amount);
        emit PendingWithdrawn(msg.sender, amount);
    }

    function voucherDigest(uint256 dealId, address buyer, uint256 nonce) external view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(VOUCHER_TYPEHASH, dealId, buyer, nonce)));
    }

    function bondFor(uint256 unitPrice) external pure returns (uint256) { return _bondFor(unitPrice); }

    function _bondFor(uint256 unitPrice) internal pure returns (uint256) { return unitPrice * BOND_BPS / 10_000; }

    function _pay(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _payOrCredit(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount, gas: 30_000}("");
        if (!ok) pendingWithdrawals[to] += amount;
    }
}
