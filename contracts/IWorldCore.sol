// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Item ids of One World. Every item is an ERC-1155 id on the WorldCore contract.
library Items {
    uint256 internal constant GOLD = 0;
    uint256 internal constant IRON = 1;
    uint256 internal constant WOOD = 2;
    uint256 internal constant SWORD = 3;
    uint256 internal constant PICKAXE = 4;
}

/// @title IWorldCore - the stable integration surface for third-party games
/// @notice WorldCore is immutable, so this interface never changes for a deployed world.
///         Items are standard ERC-1155 (balanceOf, safeTransferFrom, setApprovalForAll),
///         so any wallet, marketplace or game contract can hold and move them.
interface IWorldCore {
    struct Offer {
        address seller;
        uint64 item;
        uint128 amount;
        uint128 pricePerUnit;
    }

    struct Game {
        address developer;
        string name;
        string url;
    }

    event Joined(address indexed player, uint256 starterGold);
    event Gathered(address indexed player, uint256 indexed region, uint256 item, uint256 amount, bool usedPickaxe);
    event ToolBroken(address indexed player, uint256 item);
    event Crafted(address indexed player, uint256 indexed item, uint256 times);
    event OfferCreated(uint256 indexed id, address indexed seller, uint256 item, uint256 amount, uint256 pricePerUnit);
    event OfferFilled(uint256 indexed id, address indexed buyer, uint256 amount, uint256 cost);
    event OfferCancelled(uint256 indexed id);
    event BossAttacked(uint256 indexed epoch, address indexed player, uint256 damage, uint256 hpLeft, uint256 reward);
    event BossDefeated(uint256 indexed epoch, address indexed finisher, uint256 nextMaxHp);
    event GameRegistered(uint256 indexed id, address indexed developer, string name, string url);

    error InsufficientBalance(uint256 item, uint256 have, uint256 need);
    error NotEnoughEnergy(uint256 have, uint256 need);
    error BadRegion();
    error RegionDepleted();
    error BadItem();
    error BadAmount();
    error NotSeller();
    error OfferEmpty();
    error BadGameInfo();

    // actions (msg.sender is always the player; no one can act for someone else)
    function gather(uint256 region) external returns (uint256 amount);
    /// @notice `times` gathers in one tx (needs `times` energy). Stops early if the region runs dry.
    function gatherBatch(uint256 region, uint256 times) external returns (uint256 total);
    function craft(uint256 item, uint256 times) external;
    function createOffer(uint256 item, uint256 amount, uint256 pricePerUnit) external returns (uint256 id);
    function buy(uint256 id, uint256 amount) external;
    function cancelOffer(uint256 id) external;
    function attackBoss(uint256 swords) external returns (uint256 damage, uint256 reward);
    function registerGame(string calldata name, string calldata url) external returns (uint256 id);

    // views
    function recipe(uint256 item) external pure returns (uint256 iron, uint256 wood);
    function inventory(address player) external view returns (uint256[5] memory);
    function energyOf(address player) external view returns (uint256);
    function pickaxeWear(address player) external view returns (uint256);
    function joined(address player) external view returns (bool);
    function damageDealt(uint256 epoch, address player) external view returns (uint256);
    function regionReserves(address player) external view returns (uint256[8] memory);
    function goldLeftToday() external view returns (uint256 starterLeft, uint256 rewardLeft);
    function bossEpoch(address player) external view returns (uint256);
    function bossHp(address player) external view returns (uint256);
    function bossMaxHp(address player) external view returns (uint256);
    function nextOfferId() external view returns (uint256);
    function getOffers(uint256 from, uint256 count) external view returns (uint256[] memory ids, Offer[] memory list);
    function gameCount() external view returns (uint256);
    function getGame(uint256 id) external view returns (Game memory);
}
