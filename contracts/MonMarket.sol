// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {ERC165, IERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Items} from "./IWorldCore.sol";

/// @title MonMarket - sell world items for MON. No owner, no admin, no pause, fixed fee.
/// @notice Sellers PUSH items here (no approval):
///           safeTransferFrom(seller, market, item, amount, abi.encode(pricePerUnitWei))
///         Only produced items (iron, wood, sword, pickaxe) can be sold. Gold cannot.
contract MonMarket is ERC165, IERC1155Receiver, ReentrancyGuard {
    struct Listing {
        address seller;
        uint64 item;
        uint128 remaining;
        uint128 pricePerUnit; // wei of MON
    }

    IERC1155 public immutable world;
    mapping(uint256 => Listing) public listings;
    uint256 public nextListingId;

    event Listed(uint256 indexed id, address indexed seller, uint256 item, uint256 amount, uint256 pricePerUnit);
    event Cancelled(uint256 indexed id, uint256 refunded);

    error NotWorld();
    error BadIntent();
    error BadItem();
    error BadAmount();
    error NotSeller();
    error ListingEmpty();
    error BatchNotSupported();
    error WrongPayment();
    error NothingOwed();

    constructor(IERC1155 world_) {
        world = world_;
    }

    // ---------------------------------------------------------------- push entry point = list

    function onERC1155Received(address, address from, uint256 id, uint256 value, bytes calldata data)
        external
        nonReentrant
        returns (bytes4)
    {
        // Only real world items. Anyone can call this directly or from a fake token.
        if (msg.sender != address(world)) revert NotWorld();
        if (data.length != 32) revert BadIntent();
        if (id == Items.GOLD || id > Items.PICKAXE) revert BadItem();
        uint256 price = abi.decode(data, (uint256));
        if (value == 0 || value > type(uint128).max) revert BadAmount();
        if (price == 0 || price > type(uint128).max) revert BadAmount();
        uint256 listingId = nextListingId++;
        listings[listingId] = Listing(from, uint64(id), uint128(value), uint128(price));
        emit Listed(listingId, from, id, value, price);
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert BatchNotSupported();
    }

    // ---------------------------------------------------------------- cancel

    function cancel(uint256 listingId) external nonReentrant {
        Listing storage l = listings[listingId];
        if (l.remaining == 0) revert ListingEmpty();
        if (l.seller != msg.sender) revert NotSeller();
        uint256 back = l.remaining;
        l.remaining = 0; // effects before the transfer
        world.safeTransferFrom(address(this), msg.sender, l.item, back, "");
        emit Cancelled(listingId, back);
    }

    // ---------------------------------------------------------------- views + helpers

    function getListings(uint256 from, uint256 count) external view returns (uint256[] memory ids, Listing[] memory list) {
        uint256 end = from + count;
        if (end > nextListingId) end = nextListingId;
        uint256 n = end > from ? end - from : 0;
        ids = new uint256[](n);
        list = new Listing[](n);
        for (uint256 i = 0; i < n; i++) {
            ids[i] = from + i;
            list[i] = listings[from + i];
        }
    }

    function encodeList(uint256 price) external pure returns (bytes memory) {
        return abi.encode(price);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return interfaceId == type(IERC1155Receiver).interfaceId || super.supportsInterface(interfaceId);
    }
}
