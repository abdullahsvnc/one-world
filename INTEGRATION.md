# Plug your game into One World

One World is one ownerless contract (`WorldCore`) that holds a shared economy.
Any game, bot or contract can use it. You need no permission, no API key and no backend from us.

| | |
|---|---|
| Interface | [`contracts/IWorldCore.sol`](contracts/IWorldCore.sol) (stable for a deployed world) |
| ABI | [`sdk/abi.ts`](sdk/abi.ts) |
| Optional TS SDK | [`sdk/world.ts`](sdk/world.ts) (thin viem wrapper, holds no privilege) |
| Rule values | [`sdk/rules.ts`](sdk/rules.ts) (checked against the contract by a test) |
| Live demo | https://one-world-ten.vercel.app/ (dashboard: `/dashboard.html`) |
| Network | Monad testnet, chainId `10143`, RPC `https://testnet-rpc.monad.xyz` |
| WorldCore | `0x291485b3920a935487622d49c8d008b078b504e4` ([MonadVision](https://testnet.monadvision.com/address/0x291485b3920a935487622d49c8d008b078b504e4), [Monadscan](https://testnet.monadscan.com/address/0x291485b3920a935487622d49c8d008b078b504e4), source verified) |
| BountyBoard | `0xa70e23d208a37c9df06b5899439240971881e4a4` (example, verified) |

## 1. What the world gives you

- **Items:** standard ERC-1155 tokens on the WorldCore address.

  | id | item |
  |---|---|
  | 0 | GOLD |
  | 1 | IRON |
  | 2 | WOOD |
  | 3 | SWORD |
  | 4 | PICKAXE |

- **Production:** `gather(region)`. Regions 0–3 give iron, regions 4–7 give wood. Every gather costs energy and draws from a shared region reserve.
  - `gatherBatch(region, times)` does `times` gathers in one transaction for almost the gas of one. Collect your player's clicks and send them together.
- **Crafting:** `craft(item, times)` with fixed recipes. The inputs are burned.
- **Market:** escrowed fixed-price offers.
  - `createOffer`, `buy` and `cancelOffer`.
  - Gold cannot be listed.
- **Sink:** `attackBoss(swords)` burns swords. Damage and the gold reward are fixed by the contract.
- **Discovery:** `registerGame(name, url)` puts your game in the public list. It grants no power.

## 2. What nobody can do (including us)

- Mint items. There is no mint function. Items enter only through `gather`, `craft` and two capped daily gold budgets.
- Change the rules. They are constants, and the contract has no owner, admin or upgrade path.
- Act for a player. Every action uses `msg.sender` as the player.
- Move a player's items without their own signature. This is standard ERC-1155 behaviour.

So your game can show anything on screen, but it cannot change what the world records.
**Trust only on-chain balances, never a game's claim.**

## 3. Three ways to integrate

### A. Frontend game (most common)

The player's wallet calls WorldCore directly. Gameplay stays off-chain. Only ownership-changing moments go on-chain.

This example gathers iron for the player and reads their inventory back, with viem only:

```ts
import { createPublicClient, createWalletClient, http } from "viem";
import { monadTestnet } from "viem/chains";
import { worldAbi } from "./abi"; // copy sdk/abi.ts

const world = { address: WORLD_ADDRESS, abi: worldAbi } as const;
const pub = createPublicClient({ chain: monadTestnet, transport: http() });
const wallet = createWalletClient({ chain: monadTestnet, transport: http(), account });

const { request } = await pub.simulateContract({ ...world, functionName: "gather", args: [0n], account });
await wallet.writeContract(request);
const inv = await pub.readContract({ ...world, functionName: "inventory", args: [account.address] }); // [gold, iron, wood, sword, pickaxe]
```

`simulateContract` returns the revert reason (for example `NotEnoughEnergy`) before the player pays any gas.

### B. Bot or script (ABI only)

See [`scripts/lumberjack.ts`](scripts/lumberjack.ts). It uses only the ABI. It registers itself, cuts wood and lists the wood on the shared market.
A bot obeys the same energy, reserve and budget rules as a human.

### C. Your own contract (push pattern, no approvals)

Your contract can hold world items and add new features. The example is [`contracts/examples/BountyBoard.sol`](contracts/examples/BountyBoard.sol), which adds buy orders.

- Players **push** items to your contract with `safeTransferFrom(player, yourContract, id, amount, data)`. `data` encodes the intent.
- Your `onERC1155Received` must:
  1. Check `msg.sender == WORLD`. Otherwise anyone can fake a deposit by calling it directly.
  2. Decode and validate `data`, and revert on anything unexpected.
  3. Update your state **before** you send tokens out (checks-effects-interactions), and use a reentrancy guard.
- Never ask players for `setApprovalForAll`. One malicious or buggy game could empty every wallet that approved it.
- Pay players from your own balance. Your contract cannot mint world items.

### D. A new kind of game (what you can add, and the one rule)

**The one rule:** only the world creates raw value (gather, the two capped gold budgets). Your game can move and transform existing value as much as it wants.

| You want | How | Who must trust your game |
|---|---|---|
| A new genre on the existing actions (idle, puzzle, racing that pays in iron…) | Call `gather`, `craft`, market and boss from your frontend or bot | Nobody |
| Your own items (potions, skins, cards) | Mint them in your own ERC-1155 contract, backed by world items that players push to you (burn or escrow) | Only players who use your items |
| Skill rewards (tournaments, PvP, high scores) | Players push an entry fee into your contract; you pay winners from that pool | Only your players, only for your pool |
| A brand-new raw resource (e.g. stone) | Not possible on this world: its rules are constants. It needs a new world version | — |

- Your items are yours. Other games choose whether to accept them. The world does not vouch for them.
- A lying game can only misuse value that players gave it. It cannot change the world supply or another player's balance.

## 4. Rules (current values)

| Rule | Value |
|---|---|
| Energy | 20 max, +1 every 5 s; 1 per gather |
| Region reserve | 300 max, +1 every 2 s; shared by everyone |
| Yield | 3 per gather; 6 iron with a pickaxe (20 uses) |
| Sword | 10 iron + 2 wood |
| Pickaxe | 3 iron + 2 wood |
| Starter gold | 40 on first action; daily budget 4,000 |
| Boss | 5,500 HP, ×1.5 each epoch; 25 damage and 16 gold per sword; daily reward budget 12,500 |
| Boss kill | Refills every region |

These values came from a scripted simulation (`research/`) and were not tested with human players.
**They may change before the testnet deploy.** Read them from `sdk/rules.ts` or from the contract constants. Do not hardcode them.

## 5. Events (for dashboards and indexers)

- **World events:** `Joined`, `Gathered`, `ToolBroken`, `Crafted`, `OfferCreated`, `OfferFilled`, `OfferCancelled`, `BossAttacked`, `BossDefeated`, `GameRegistered`.
- **ERC-1155 events:** `TransferSingle` and `TransferBatch` for every balance change.
  - Burns go to `0x0`.
  - Market escrow goes to the WorldCore address.

Read logs in ranges of **100 blocks or less** (deploy block `85508743`). The testnet `eth_getLogs` limit is not documented, and 100 is the mainnet public RPC default.

## 6. Monad notes

| Topic | Note | Status |
|---|---|---|
| Gas | Monad charges the **gas limit**, not the gas used. Use `estimateGas` as the exact limit (testnet: estimate == used). Measured on testnet (v2.1): first gather 177k, gather 73k, `gatherBatch` x5 75k, x10 86k, craft 95k, attackBoss 122k. ~0.008–0.018 MON per tx at ~102 gwei. **Batch clicks: you pay per transaction, not per click.** | Verified (docs + measured) |
| Blocks | ~300 ms; finalized after 2 blocks | Verified in Monad docs |
| Public RPC | 20 requests/s | Verified; per-IP behaviour not verified |
| Fallback RPCs | `https://rpc.ankr.com/monad_testnet` (300 req / 10 s), `https://rpc-testnet.monadinfra.com`. The public RPCs returned 429 to us quickly; batch reads with Multicall3 (`0xcA11bde05977b3631167028862bE2a173976CA11`). | Measured 2026-12-05 |
| Nonces | Track locally (viem `nonceManager`). The `pending` tag equals `latest`. | — |
| Hot slots | Boss HP and the gold budgets are shared slots. Parallel transactions on them are re-executed: correct, but slower. | Inferred from docs |

## 7. Errors you will see

| Error | Meaning |
|---|---|
| `NotEnoughEnergy(have, need)` | Wait for regen |
| `RegionDepleted` | Pick another region |
| `BadRegion` | Region id is 8 or higher |
| `InsufficientBalance(item, have, need)` | Not enough of that item |
| `BadItem` | Wrong item for this action, or gold listed on the market |
| `BadAmount` | Zero, or above what is available |
| `NotSeller` | Only the seller can cancel |
| `OfferEmpty` | The offer is sold out or cancelled |
| `BadGameInfo` | Name must be 1–48 bytes; URL at most 200 bytes |

## 8. Checklist before you ship

- [ ] Every balance on screen is read from the chain.
- [ ] No `setApprovalForAll` anywhere in your UI.
- [ ] Your receiver contract checks `msg.sender == WORLD` and uses checks-effects-interactions with a reentrancy guard.
- [ ] Text written by others (game names, URLs) is escaped before rendering.
- [ ] You registered your game with `registerGame(name, url)`.
