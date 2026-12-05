// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {ERC165, IERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Items} from "../IWorldCore.sol";

/// @title BountyBoard - a THIRD-PARTY example built on One World without permission
/// @notice Adds buy orders, a feature the world core does not have.
///         It needs no approval: players PUSH tokens to it with an intent in `data`.
///           post: safeTransferFrom(buyer, board, GOLD, price*amount, encodePost(item, amount))
///           fill: safeTransferFrom(seller, board, item, n, encodeFill(bountyId))
///         It cannot mint anything and cannot touch tokens that were not pushed to it.
contract BountyBoard is ERC165, IERC1155Receiver, ReentrancyGuard {
    uint8 public constant POST = 1;
    uint8 public constant FILL = 2;

    struct Bounty {
        address buyer;
        uint64 item;
        uint128 remaining;
        uint128 pricePerUnit; // gold
    }

    IERC1155 public immutable world;
    mapping(uint256 => Bounty) public bounties;
    uint256 public nextBountyId;

    event BountyPosted(uint256 indexed id, address indexed buyer, uint256 item, uint256 amount, uint256 pricePerUnit);
    event BountyFilled(uint256 indexed id, address indexed seller, uint256 amount, uint256 paid);
    event BountyCancelled(uint256 indexed id, uint256 refund);

    error NotWorld();
    error BadIntent();
    error BadItem();
    error BadAmount();
    error NotBuyer();
    error BountyEmpty();
    error BatchNotSupported();

    constructor(IERC1155 world_) {
        world = world_;
    }

    // ---------------------------------------------------------------- push entry point

    function onERC1155Received(address, address from, uint256 id, uint256 value, bytes calldata data)
        external
        nonReentrant
        returns (bytes4)
    {
        // Only real world items. Anyone can call this function directly or from a fake token.
        if (msg.sender != address(world)) revert NotWorld();
        if (data.length != 96) revert BadIntent();
        (uint8 kind, uint256 a, uint256 b) = abi.decode(data, (uint8, uint256, uint256));
        if (kind == POST) _post(from, id, value, a, b);
        else if (kind == FILL) _fill(from, id, value, a);
        else revert BadIntent();
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert BatchNotSupported();
    }

    // ---------------------------------------------------------------- pull back unfilled gold

    function cancel(uint256 bountyId) external nonReentrant {
        Bounty storage bo = bounties[bountyId];
        if (bo.buyer != msg.sender) revert NotBuyer();
        if (bo.remaining == 0) revert BountyEmpty();
        uint256 refund = uint256(bo.remaining) * bo.pricePerUnit;
        bo.remaining = 0; // effects before the transfer
        world.safeTransferFrom(address(this), msg.sender, Items.GOLD, refund, "");
        emit BountyCancelled(bountyId, refund);
    }

    // ---------------------------------------------------------------- helpers for frontends

    function encodePost(uint256 item, uint256 amount) external pure returns (bytes memory) {
        return abi.encode(POST, item, amount);
    }

    function encodeFill(uint256 bountyId) external pure returns (bytes memory) {
        return abi.encode(FILL, bountyId, uint256(0));
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return interfaceId == type(IERC1155Receiver).interfaceId || super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------- internals

    function _post(address buyer, uint256 id, uint256 goldIn, uint256 item, uint256 amount) internal {
        if (id != Items.GOLD) revert BadItem();
        if (item == Items.GOLD || item > Items.PICKAXE) revert BadItem();
        if (amount == 0 || amount > type(uint128).max || goldIn % amount != 0) revert BadAmount();
        uint256 price = goldIn / amount;
        if (price == 0 || price > type(uint128).max) revert BadAmount();
        uint256 bountyId = nextBountyId++;
        bounties[bountyId] = Bounty(buyer, uint64(item), uint128(amount), uint128(price));
        emit BountyPosted(bountyId, buyer, item, amount, price);
    }

    function _fill(address seller, uint256 id, uint256 value, uint256 bountyId) internal {
        Bounty storage bo = bounties[bountyId];
        if (bo.remaining == 0) revert BountyEmpty();
        if (id != bo.item) revert BadItem();
        if (value == 0 || value > bo.remaining) revert BadAmount();
        uint256 paid = value * bo.pricePerUnit;
        bo.remaining -= uint128(value); // effects before any transfer
        address buyer = bo.buyer;
        world.safeTransferFrom(address(this), seller, Items.GOLD, paid, "");
        world.safeTransferFrom(address(this), buyer, id, value, "");
        emit BountyFilled(bountyId, seller, value, paid);
    }
}
