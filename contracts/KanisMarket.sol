// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract KanisMarket is EIP712("KanisMarket", "1"), ReentrancyGuard {
    uint8 public constant SHARDS = 16;
    bytes32 private constant VOUCHER = keccak256("Voucher(uint256 dealId,address buyer,uint256 nonce)");

    enum Phase { Open, Auction, Settled, Cancelled }

    struct Terms {
        uint128 ceiling;
        uint128 decrement;
        uint32 minimumBuyers;
        uint32 joinSeconds;
        uint32 bidSeconds;
        uint32 deliverySeconds;
    }

    struct Deal {
        Terms terms;
        address creator;
        address merchant;
        uint128 price;
        uint64 joinUntil;
        uint64 bidUntil;
        uint64 deliverUntil;
        uint32 buyers;
        uint32 delivered;
        Phase phase;
        bool bondPaid;
    }

    struct Position {
        bool joined;
        bool rebated;
        bool redeemed;
        bool refunded;
    }

    uint256 public dealCount;
    mapping(uint256 id => Deal) private pools;
    mapping(uint256 id => uint32[SHARDS]) private counts;
    mapping(uint256 id => mapping(address buyer => Position)) public positions;
    mapping(address account => uint256) public credit;

    event DealCreated(uint256 indexed id, address indexed creator, uint128 ceiling, uint32 minimumBuyers);
    event BuyerJoined(uint256 indexed id, address indexed buyer, uint8 indexed shard);
    event AuctionStarted(uint256 indexed id, uint32 buyers, uint64 bidUntil);
    event BidPlaced(uint256 indexed id, address indexed merchant, uint128 price, uint256 bond);
    event AuctionClosed(uint256 indexed id, Phase phase, address indexed merchant, uint128 price);
    event RebatePaid(uint256 indexed id, address indexed buyer, uint256 amount);
    event VoucherRedeemed(uint256 indexed id, address indexed buyer, address indexed merchant, uint128 price);
    event DepositRefunded(uint256 indexed id, address indexed buyer, uint256 amount, uint256 bondShare);
    event BondReleased(uint256 indexed id, address indexed merchant, uint256 amount);
    event CreditWithdrawn(address indexed account, address indexed recipient, uint256 amount);

    error InvalidTerms();
    error UnknownDeal();
    error Unavailable();
    error Unauthorized();
    error InvalidAmount();
    error InvalidVoucher();
    error EmptyPool();
    error NothingDue();
    error TransferFailed();

    function createDeal(Terms calldata terms) external returns (uint256 id) {
        if (
            terms.decrement == 0 || terms.decrement >= terms.ceiling ||
            bondPerBuyer(terms.ceiling - terms.decrement) == 0 || terms.minimumBuyers == 0 ||
            terms.joinSeconds == 0 || terms.bidSeconds == 0 || terms.deliverySeconds == 0
        ) revert InvalidTerms();

        id = ++dealCount;
        Deal storage pool = pools[id];
        pool.terms = terms;
        pool.creator = msg.sender;
        pool.price = terms.ceiling;
        pool.joinUntil = uint64(block.timestamp + terms.joinSeconds);
        emit DealCreated(id, msg.sender, terms.ceiling, terms.minimumBuyers);
    }

    function getDeal(uint256 id) external view returns (Deal memory) {
        return _pool(id);
    }

    function getShards(uint256 id) external view returns (uint32[SHARDS] memory) {
        _pool(id);
        return counts[id];
    }

    function join(uint256 id) external payable {
        Deal storage pool = _pool(id);
        Position storage buyer = positions[id][msg.sender];
        if (pool.phase != Phase.Open || block.timestamp > pool.joinUntil || buyer.joined) revert Unavailable();
        if (msg.value != pool.terms.ceiling) revert InvalidAmount();

        uint8 shard = uint8(uint160(msg.sender) % SHARDS);
        buyer.joined = true;
        counts[id][shard]++;
        emit BuyerJoined(id, msg.sender, shard);
    }

    function start(uint256 id) external {
        Deal storage pool = _pool(id);
        if (pool.phase != Phase.Open) revert Unavailable();
        if (block.timestamp <= pool.joinUntil && msg.sender != pool.creator) revert Unauthorized();

        uint32 buyers = _total(id);
        if (buyers < pool.terms.minimumBuyers) revert EmptyPool();
        pool.buyers = buyers;
        pool.phase = Phase.Auction;
        pool.bidUntil = uint64(block.timestamp + pool.terms.bidSeconds);
        emit AuctionStarted(id, buyers, pool.bidUntil);
    }

    function cancel(uint256 id) external {
        Deal storage pool = _pool(id);
        if (pool.phase != Phase.Open || block.timestamp <= pool.joinUntil || _total(id) >= pool.terms.minimumBuyers) {
            revert Unavailable();
        }
        _finish(id, pool);
    }

    function bid(uint256 id, uint128 price) external payable {
        Deal storage pool = _pool(id);
        if (pool.phase != Phase.Auction || block.timestamp > pool.bidUntil) revert Unavailable();
        if (msg.sender == pool.merchant) revert Unauthorized();
        if (price >= pool.price || pool.price - price < pool.terms.decrement) revert InvalidAmount();

        uint256 bond = bondPerBuyer(price) * pool.buyers;
        if (bond == 0 || msg.value != bond) revert InvalidAmount();
        if (pool.merchant != address(0)) {
            credit[pool.merchant] += bondPerBuyer(pool.price) * pool.buyers;
        }
        pool.merchant = msg.sender;
        pool.price = price;
        emit BidPlaced(id, msg.sender, price, bond);
    }

    function close(uint256 id) external {
        Deal storage pool = _pool(id);
        if (pool.phase != Phase.Auction || block.timestamp <= pool.bidUntil) revert Unavailable();
        _finish(id, pool);
    }

    function rebate(uint256 id) external nonReentrant {
        Deal storage pool = _pool(id);
        Position storage buyer = positions[id][msg.sender];
        if (
            pool.phase != Phase.Settled || block.timestamp > pool.deliverUntil ||
            !buyer.joined || buyer.rebated || buyer.redeemed || buyer.refunded
        ) revert NothingDue();

        buyer.rebated = true;
        uint256 amount = pool.terms.ceiling - pool.price;
        _payOrCredit(msg.sender, amount);
        emit RebatePaid(id, msg.sender, amount);
    }

    function redeem(uint256 id, address buyerAddress, uint256 nonce, bytes calldata signature) external nonReentrant {
        Deal storage pool = _pool(id);
        Position storage buyer = positions[id][buyerAddress];
        if (pool.phase != Phase.Settled || block.timestamp > pool.deliverUntil || msg.sender != pool.merchant) revert Unauthorized();
        if (!buyer.joined || buyer.redeemed || buyer.refunded) revert InvalidVoucher();
        if (ECDSA.recover(voucherDigest(id, buyerAddress, nonce), signature) != buyerAddress) revert InvalidVoucher();

        uint256 change = buyer.rebated ? 0 : pool.terms.ceiling - pool.price;
        buyer.redeemed = true;
        buyer.rebated = true;
        pool.delivered++;
        _payOrCredit(pool.merchant, pool.price);
        if (change != 0) {
            _payOrCredit(buyerAddress, change);
            emit RebatePaid(id, buyerAddress, change);
        }
        emit VoucherRedeemed(id, buyerAddress, pool.merchant, pool.price);
    }

    function refund(uint256 id) external nonReentrant {
        Deal storage pool = _pool(id);
        Position storage buyer = positions[id][msg.sender];
        if (!buyer.joined || buyer.redeemed || buyer.refunded) revert NothingDue();

        uint256 deposit = pool.terms.ceiling;
        uint256 share;
        if (pool.phase == Phase.Settled && block.timestamp > pool.deliverUntil) {
            if (buyer.rebated) deposit = pool.price;
            share = bondPerBuyer(pool.price);
        } else if (pool.phase != Phase.Cancelled) revert Unavailable();

        buyer.refunded = true;
        _payOrCredit(msg.sender, deposit + share);
        emit DepositRefunded(id, msg.sender, deposit, share);
    }

    function releaseBond(uint256 id) external nonReentrant {
        Deal storage pool = _pool(id);
        if (pool.phase != Phase.Settled || msg.sender != pool.merchant) revert Unauthorized();
        if (pool.bondPaid || pool.delivered == 0) revert NothingDue();
        if (pool.delivered != pool.buyers && block.timestamp <= pool.deliverUntil) revert Unavailable();

        pool.bondPaid = true;
        uint256 amount = bondPerBuyer(pool.price) * pool.delivered;
        _payOrCredit(msg.sender, amount);
        emit BondReleased(id, msg.sender, amount);
    }

    function withdraw(address payable recipient) external nonReentrant {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingDue();
        if (recipient == address(0) || recipient == address(this)) revert Unauthorized();
        credit[msg.sender] = 0;
        (bool paid,) = recipient.call{value: amount}("");
        if (!paid) revert TransferFailed();
        emit CreditWithdrawn(msg.sender, recipient, amount);
    }

    function voucherDigest(uint256 id, address buyer, uint256 nonce) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(VOUCHER, id, buyer, nonce)));
    }

    function bondPerBuyer(uint128 price) public pure returns (uint256) {
        return uint256(price) * 15 / 100;
    }

    function _finish(uint256 id, Deal storage pool) private {
        if (pool.merchant == address(0)) {
            pool.phase = Phase.Cancelled;
        } else {
            pool.phase = Phase.Settled;
            pool.deliverUntil = uint64(block.timestamp + pool.terms.deliverySeconds);
        }
        emit AuctionClosed(id, pool.phase, pool.merchant, pool.price);
    }

    function _pool(uint256 id) private view returns (Deal storage pool) {
        pool = pools[id];
        if (pool.creator == address(0)) revert UnknownDeal();
    }

    function _total(uint256 id) private view returns (uint32 total) {
        for (uint8 shard; shard < SHARDS; shard++) total += counts[id][shard];
    }

    function _payOrCredit(address recipient, uint256 amount) private {
        (bool paid,) = payable(recipient).call{value: amount, gas: 30_000}("");
        if (!paid) credit[recipient] += amount;
    }
}
