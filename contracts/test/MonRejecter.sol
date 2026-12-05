// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IWorldCore} from "../IWorldCore.sol";

interface IMonMarketBuy {
    function buy(uint256 listingId, uint256 amount, uint256 gameId) external payable;
}

/// @dev TEST ONLY. A seller contract that either refuses MON, or tries to re-enter the market
///      from receive() and records whether that worked.
contract MonRejecter {
    IWorldCore public immutable world;
    IMonMarketBuy public immutable market;
    bool public reenter;
    bool public reentered;

    constructor(IWorldCore world_, IMonMarketBuy market_, bool reenter_) {
        world = world_;
        market = market_;
        reenter = reenter_;
    }

    /// Gathers iron from region 0 and lists `amount` of it at `price`.
    function gatherAndList(uint256 amount, uint256 price) external {
        world.gather(0);
        IERC1155(address(world)).safeTransferFrom(address(this), address(market), 1, amount, abi.encode(price));
    }

    receive() external payable {
        if (!reenter) revert("no MON please");
        try market.buy{value: msg.value}(0, 1, type(uint256).max) {
            reentered = true;
        } catch {}
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }
}
