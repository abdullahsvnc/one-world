// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IWorldCore, Items} from "./IWorldCore.sol";

/// @title One World - ownerless shared economy for independent games
/// @notice No owner, no admin, no upgrade path, no privileged mint.
///         Every game (and every bot) calls the same public functions and is bound by the same rules.
///         Items are standard ERC-1155 tokens, so wallets and third-party contracts can hold and move them.
///         Items enter the world ONLY through gather (energy + region reserves), craft (burns inputs)
///         and two capped daily gold budgets. No game can mint.
/// @dev All world-internal moves use ERC1155._update directly: no receiver callbacks, so the core
///      has no reentrancy surface. Only the standard public transfer functions call receivers.
contract WorldCore is ERC1155, IWorldCore {
    string public constant VERSION = "2.1.0";
    string public constant name = "One World";
    string public constant symbol = "WORLD";

    // ------------------------------------------------------------------
    // Items (same ids as library Items)
    // ------------------------------------------------------------------
    uint256 public constant GOLD = Items.GOLD;
    uint256 public constant IRON = Items.IRON;
    uint256 public constant WOOD = Items.WOOD;
    uint256 public constant SWORD = Items.SWORD;
    uint256 public constant PICKAXE = Items.PICKAXE;
    uint256 public constant ITEM_COUNT = 5;

    // ------------------------------------------------------------------
    // Rules ("physics of the world"). Constants: nobody can change them after deploy.
    // Values tuned by research/sim.mjs so a 15-50 player demo kills the first boss at ~minute 10-12
    // (scripted players; not yet play-tested with humans).
    // ------------------------------------------------------------------
    uint256 public constant ENERGY_CAP = 20;
    uint256 public constant ENERGY_REGEN_SECONDS = 5; // +1 energy every 5 s
    uint256 public constant GATHER_ENERGY = 1;

    uint256 public constant REGION_COUNT = 8; // regions 0-3: iron, 4-7: wood
    uint256 public constant IRON_REGIONS = 4;
    uint256 public constant REGION_MAX_RESERVE = 300;
    uint256 public constant REGION_REGEN_SECONDS = 2; // +1 reserve every 2 s
    uint256 public constant BASE_YIELD = 3;
    uint256 public constant PICKAXE_YIELD = 6; // iron only
    uint256 public constant PICKAXE_DURABILITY = 20; // uses per pickaxe

    uint256 public constant SWORD_IRON = 10;
    uint256 public constant SWORD_WOOD = 2;
    uint256 public constant PICKAXE_IRON = 3;
    uint256 public constant PICKAXE_WOOD = 2;

    // Two separate gold budgets per UTC day, so boss rewards can never starve new players.
    uint256 public constant STARTER_GOLD = 40;
    uint256 public constant STARTER_DAILY_CAP = 4_000; // = 100 new players per UTC day
    uint256 public constant BOSS_REWARD_PER_SWORD = 16; // ~ market price of a sword: warriors break even
    uint256 public constant REWARD_DAILY_CAP = 12_500;

    uint256 public constant BOSS_BASE_HP = 5_500;
    uint256 public constant SWORD_DAMAGE = 25;

    uint256 public constant GAME_NAME_MAX = 48;
    uint256 public constant GAME_URL_MAX = 200;

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------
    /// @dev All per-player state in ONE storage slot: one read + one write per action.
    ///      (Monad bills the gas limit, so every saved slot access is saved MON.)
    struct Player {
        uint64 energy;
        uint64 lastTs; // energy regen clock
        uint32 pickaxeWear;
        bool joined;
    }

    struct Region {
        uint128 reserve;
        uint64 lastTs;
    }

    mapping(address => Player) internal _players;

    Region[REGION_COUNT] internal _regions;

    mapping(uint256 => Offer) public offers;
    uint256 public nextOfferId;

    uint256 public goldDay;
    uint256 public starterEmittedToday;
    uint256 public rewardEmittedToday;

    uint256 public bossEpoch;
    uint256 public bossHp;
    uint256 public bossMaxHp;
    mapping(uint256 => mapping(address => uint256)) public damageDealt; // epoch => player => damage

    Game[] internal _games;

    constructor() ERC1155("") {
        for (uint256 i = 0; i < REGION_COUNT; i++) {
            _regions[i] = Region(uint128(REGION_MAX_RESERVE), uint64(block.timestamp));
        }
        bossEpoch = 1;
        bossMaxHp = BOSS_BASE_HP;
        bossHp = BOSS_BASE_HP;
    }

    // ==================================================================
    // Production: anyone, any app, same rules
    // ==================================================================

    /// @notice Gather from a region. Regions 0-3 give IRON, 4-7 give WOOD.
    ///         A pickaxe doubles iron yield and wears out after PICKAXE_DURABILITY uses.
    function gather(uint256 region) external returns (uint256 amount) {
        return gatherBatch(region, 1);
    }

    /// @notice `times` gathers in one transaction: same result as `times` single gathers in a row
    ///         (same block), but one region write, one player write, one mint and one event.
    ///         Needs `times` energy. If the region runs dry part-way, it stops and spends energy
    ///         only for the gathers that ran. Reverts RegionDepleted only if the region is empty at the start.
    function gatherBatch(uint256 region, uint256 times) public returns (uint256 total) {
        if (region >= REGION_COUNT) revert BadRegion();
        if (times == 0) revert BadAmount();
        Player memory p = _autoJoin();
        (uint256 energy, uint64 energyTs) = _currentEnergy(p);
        if (energy < times * GATHER_ENERGY) revert NotEnoughEnergy(energy, times * GATHER_ENERGY);

        uint256 item = region < IRON_REGIONS ? IRON : WOOD;
        uint256 picks = item == IRON ? balanceOf(msg.sender, PICKAXE) : 0;
        GatherRun memory g = _runGather(_regions[region], times, picks, p.pickaxeWear);

        p.energy = uint64(energy - g.done * GATHER_ENERGY);
        p.lastTs = energyTs;
        p.pickaxeWear = uint32(g.wear);
        _players[msg.sender] = p;

        if (g.broken > 0) {
            _burn1(msg.sender, PICKAXE, g.broken);
            for (uint256 i = 0; i < g.broken; i++) {
                emit ToolBroken(msg.sender, PICKAXE);
            }
        }
        total = g.total;
        _mint1(msg.sender, item, total);
        emit Gathered(msg.sender, region, item, total, g.usedPickaxe);
    }

    struct GatherRun {
        uint256 total;
        uint256 done;
        uint256 wear;
        uint256 broken;
        bool usedPickaxe;
    }

    /// @dev Runs up to `times` gathers on one region in memory, then writes the region once.
    ///      `picks` = pickaxes held (0 for wood regions). times <= ENERGY_CAP, so the loop is bounded.
    function _runGather(Region storage r, uint256 times, uint256 picks, uint256 wear)
        private
        returns (GatherRun memory g)
    {
        (uint256 reserve, uint64 ts) = _regionState(r);
        if (reserve == 0) revert RegionDepleted();
        g.wear = wear;
        while (g.done < times && reserve > 0) {
            uint256 y = BASE_YIELD;
            if (picks > 0) {
                y = PICKAXE_YIELD;
                g.usedPickaxe = true;
                if (++g.wear >= PICKAXE_DURABILITY) {
                    g.wear = 0;
                    picks--;
                    g.broken++;
                }
            }
            if (y > reserve) y = reserve;
            reserve -= y;
            g.total += y;
            g.done++;
        }
        r.reserve = uint128(reserve);
        r.lastTs = ts;
    }

    // ==================================================================
    // Transformation: fixed recipes, inputs are burned
    // ==================================================================

    function recipe(uint256 item) public pure returns (uint256 iron, uint256 wood) {
        if (item == SWORD) return (SWORD_IRON, SWORD_WOOD);
        if (item == PICKAXE) return (PICKAXE_IRON, PICKAXE_WOOD);
        revert BadItem();
    }

    function craft(uint256 item, uint256 times) external {
        if (times == 0 || times > type(uint128).max) revert BadAmount();
        (uint256 iron, uint256 wood) = recipe(item);
        _autoJoin();
        _burn1(msg.sender, IRON, iron * times);
        _burn1(msg.sender, WOOD, wood * times);
        _mint1(msg.sender, item, times);
        emit Crafted(msg.sender, item, times);
    }

    // ==================================================================
    // Exchange: escrowed fixed-price offers, atomic settlement
    // ==================================================================

    function createOffer(uint256 item, uint256 amount, uint256 pricePerUnit) external returns (uint256 id) {
        if (item == GOLD || item >= ITEM_COUNT) revert BadItem();
        if (amount == 0 || pricePerUnit == 0 || amount > type(uint128).max || pricePerUnit > type(uint128).max) {
            revert BadAmount();
        }
        _autoJoin();
        _move(msg.sender, address(this), item, amount); // escrow held by this contract
        id = nextOfferId++;
        offers[id] = Offer(msg.sender, uint64(item), uint128(amount), uint128(pricePerUnit));
        emit OfferCreated(id, msg.sender, item, amount, pricePerUnit);
    }

    /// @notice Buy part or all of an offer. Either both sides move or the tx reverts.
    function buy(uint256 id, uint256 amount) external {
        Offer storage o = offers[id];
        if (o.amount == 0) revert OfferEmpty();
        if (amount == 0 || amount > o.amount) revert BadAmount();
        _autoJoin();
        uint256 cost = amount * o.pricePerUnit;
        o.amount -= uint128(amount);
        _move(msg.sender, o.seller, GOLD, cost);
        _move(address(this), msg.sender, o.item, amount);
        emit OfferFilled(id, msg.sender, amount, cost);
    }

    function cancelOffer(uint256 id) external {
        Offer storage o = offers[id];
        if (o.seller != msg.sender) revert NotSeller();
        if (o.amount == 0) revert OfferEmpty();
        uint256 back = o.amount;
        o.amount = 0;
        _move(address(this), msg.sender, o.item, back);
        emit OfferCancelled(id);
    }

    // ==================================================================
    // Sink + gold source: the world boss (The Great Forge event)
    // ==================================================================

    /// @notice Spend swords against the shared boss. Damage is deterministic.
    ///         Reward comes from the capped daily reward budget, never from thin air.
    ///         Defeating the boss refills every region: battle affects miners.
    function attackBoss(uint256 swords) external returns (uint256 damage, uint256 reward) {
        if (swords == 0 || swords > type(uint128).max) revert BadAmount();
        _autoJoin();
        _burn1(msg.sender, SWORD, swords);

        uint256 hp = bossHp;
        damage = swords * SWORD_DAMAGE;
        if (damage > hp) damage = hp;
        hp -= damage;

        uint256 epoch = bossEpoch;
        damageDealt[epoch][msg.sender] += damage;
        reward = _emitReward(msg.sender, swords * BOSS_REWARD_PER_SWORD);
        emit BossAttacked(epoch, msg.sender, damage, hp, reward);

        if (hp == 0) {
            uint256 nextMax = (bossMaxHp * 3) / 2;
            emit BossDefeated(epoch, msg.sender, nextMax);
            bossEpoch = epoch + 1;
            bossMaxHp = nextMax;
            bossHp = nextMax;
            for (uint256 i = 0; i < REGION_COUNT; i++) {
                _regions[i] = Region(uint128(REGION_MAX_RESERVE), uint64(block.timestamp));
            }
        } else {
            bossHp = hp;
        }
    }

    // ==================================================================
    // Game registry: discovery only. Registering grants NO power.
    // ==================================================================

    function registerGame(string calldata gameName, string calldata url) external returns (uint256 id) {
        uint256 n = bytes(gameName).length;
        if (n == 0 || n > GAME_NAME_MAX || bytes(url).length > GAME_URL_MAX) revert BadGameInfo();
        id = _games.length;
        _games.push(Game(msg.sender, gameName, url));
        emit GameRegistered(id, msg.sender, gameName, url);
    }

    function gameCount() external view returns (uint256) {
        return _games.length;
    }

    function getGame(uint256 id) external view returns (Game memory) {
        return _games[id];
    }

    // ==================================================================
    // Views
    // ==================================================================

    function inventory(address player) external view returns (uint256[ITEM_COUNT] memory out) {
        for (uint256 i = 0; i < ITEM_COUNT; i++) {
            out[i] = balanceOf(player, i);
        }
    }

    function energyOf(address player) public view returns (uint256 e) {
        Player memory p = _players[player];
        if (!p.joined) return ENERGY_CAP;
        (e,) = _currentEnergy(p);
    }

    function pickaxeWear(address player) external view returns (uint256) {
        return _players[player].pickaxeWear;
    }

    function joined(address player) external view returns (bool) {
        return _players[player].joined;
    }

    function regionReserves() external view returns (uint256[REGION_COUNT] memory out) {
        for (uint256 i = 0; i < REGION_COUNT; i++) {
            (out[i],) = _regionState(_regions[i]);
        }
    }

    function goldLeftToday() external view returns (uint256 starterLeft, uint256 rewardLeft) {
        if (block.timestamp / 1 days != goldDay) return (STARTER_DAILY_CAP, REWARD_DAILY_CAP);
        return (STARTER_DAILY_CAP - starterEmittedToday, REWARD_DAILY_CAP - rewardEmittedToday);
    }

    function getOffers(uint256 from, uint256 count) external view returns (uint256[] memory ids, Offer[] memory list) {
        uint256 end = from + count;
        if (end > nextOfferId) end = nextOfferId;
        uint256 n = end > from ? end - from : 0;
        ids = new uint256[](n);
        list = new Offer[](n);
        for (uint256 i = 0; i < n; i++) {
            ids[i] = from + i;
            list[i] = offers[from + i];
        }
    }

    /// @notice Fully on-chain ERC-1155 metadata. No server, no IPFS.
    function uri(uint256 id) public pure override returns (string memory) {
        string memory itemName = _itemName(id);
        return string.concat(
            "data:application/json;utf8,{\"name\":\"",
            itemName,
            "\",\"description\":\"One World item #",
            Strings.toString(id),
            ". Shared by every game that plugs into the world.\"}"
        );
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == type(IWorldCore).interfaceId || super.supportsInterface(interfaceId);
    }

    // ==================================================================
    // Internals
    // ==================================================================

    function _itemName(uint256 id) internal pure returns (string memory) {
        if (id == GOLD) return "Gold";
        if (id == IRON) return "Iron";
        if (id == WOOD) return "Wood";
        if (id == SWORD) return "Sword";
        if (id == PICKAXE) return "Pickaxe";
        revert BadItem();
    }

    /// @dev Returns the caller's (possibly new) player record, read with a single SLOAD.
    function _autoJoin() internal returns (Player memory p) {
        p = _players[msg.sender];
        if (p.joined) return p;
        p = Player(uint64(ENERGY_CAP), uint64(block.timestamp), 0, true);
        _players[msg.sender] = p;
        _rollDay();
        uint256 left = STARTER_DAILY_CAP - starterEmittedToday;
        uint256 g = STARTER_GOLD < left ? STARTER_GOLD : left;
        if (g > 0) {
            starterEmittedToday += g;
            _mint1(msg.sender, GOLD, g);
        }
        emit Joined(msg.sender, g);
    }

    /// @dev Boss reward gold, bounded by REWARD_DAILY_CAP. Sybil wallets share the same cap.
    function _emitReward(address to, uint256 want) internal returns (uint256 got) {
        _rollDay();
        uint256 left = REWARD_DAILY_CAP - rewardEmittedToday;
        got = want < left ? want : left;
        if (got == 0) return 0;
        rewardEmittedToday += got;
        _mint1(to, GOLD, got);
    }

    function _rollDay() internal {
        uint256 day = block.timestamp / 1 days;
        if (day != goldDay) {
            goldDay = day;
            starterEmittedToday = 0;
            rewardEmittedToday = 0;
        }
    }

    function _single(uint256 id, uint256 amount) private pure returns (uint256[] memory ids, uint256[] memory values) {
        ids = new uint256[](1);
        values = new uint256[](1);
        ids[0] = id;
        values[0] = amount;
    }

    function _check(address from, uint256 id, uint256 amount) private view {
        uint256 have = balanceOf(from, id);
        if (have < amount) revert InsufficientBalance(id, have, amount);
    }

    function _mint1(address to, uint256 id, uint256 amount) private {
        (uint256[] memory ids, uint256[] memory values) = _single(id, amount);
        _update(address(0), to, ids, values);
    }

    function _burn1(address from, uint256 id, uint256 amount) private {
        _check(from, id, amount);
        (uint256[] memory ids, uint256[] memory values) = _single(id, amount);
        _update(from, address(0), ids, values);
    }

    function _move(address from, address to, uint256 id, uint256 amount) private {
        _check(from, id, amount);
        (uint256[] memory ids, uint256[] memory values) = _single(id, amount);
        _update(from, to, ids, values);
    }

    function _currentEnergy(Player memory p) internal view returns (uint256 e, uint64 ts) {
        uint256 gained = (block.timestamp - p.lastTs) / ENERGY_REGEN_SECONDS;
        e = p.energy + gained;
        if (e >= ENERGY_CAP) {
            e = ENERGY_CAP;
            ts = uint64(block.timestamp);
        } else {
            // keep the partial regen tick instead of throwing it away
            ts = uint64(p.lastTs + gained * ENERGY_REGEN_SECONDS);
        }
    }

    /// @dev Same partial-tick rule as energy: time that has not yet produced a unit is kept.
    function _regionState(Region storage r) internal view returns (uint256 v, uint64 ts) {
        uint256 gained = (block.timestamp - r.lastTs) / REGION_REGEN_SECONDS;
        v = uint256(r.reserve) + gained;
        if (v >= REGION_MAX_RESERVE) {
            v = REGION_MAX_RESERVE;
            ts = uint64(block.timestamp);
        } else {
            ts = uint64(r.lastTs + gained * REGION_REGEN_SECONDS);
        }
    }
}
