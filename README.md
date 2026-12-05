# One World

**One economy. Independent games. No owner.**

One World is an ownerless on-chain economy on Monad. Independent games plug into it without asking anyone.
Each game decides its own gameplay off-chain. Ownership, production limits, crafting, trade and the world boss are on-chain rules that nobody can change.

## Why a chain, not a shared database
- The games come from different developers who do not trust each other.
- A shared server would make one developer the owner of everyone's economy. That developer could mint, change rules or shut it down.
- `WorldCore` has no owner, no admin, no upgrade path and no mint function. A test checks the ABI for this.
- Any developer can call the same public functions with no API key and no permission. `scripts/lumberjack.ts` is an app we did not plan for, and it trades in the same economy.

## The loop
```
Mine It (gather)  ──iron/wood──▶  Market (escrow, atomic)  ──▶  Forge It (craft)
      ▲                                                            │ swords
      └──── regions refill when the boss falls ◀── Forge Defense (attackBoss: sink + gold source)
```

## Rules (constants in `contracts/WorldCore.sol`)
| Rule | Value |
|---|---|
| Energy | 30 max, +1 every 2 s, gather costs 1 |
| Regions | 0–3 iron, 4–7 wood. 600 reserve each, +1/s |
| Yield | 3 per gather. Pickaxe: 6 iron, breaks after 20 uses |
| Recipes | Sword = 5 iron + 1 wood. Pickaxe = 3 iron + 2 wood |
| Gold | Enters only through starter gold (50) and boss rewards (10/sword). Hard world cap: 20,000 per UTC day |
| Boss | 1,000 HP, 25 damage per sword. Each new epoch has 1.5× HP. A kill refills every region |

Sybil wallets can claim starter gold. They still share the same daily gold cap and the same finite region reserves, so they cannot inflate the world beyond those limits.

## Monad fit
- Every click is a transaction, so the design depends on fast blocks and low fees.
- Player data and each region live in separate storage slots. Unrelated actions do not write the same slot, which suits Monad's optimistic parallel execution.
- Honest limit: the boss HP and the daily gold counter are shared hot slots. We have not run a throughput test, so we make no TPS claim.

## Run locally
```
npm install
npx hardhat test                 # 13 contract tests
npx hardhat node                 # terminal 1
npm run deploy:local             # writes app/.env.local
npx tsx tools/funder.ts --local  # terminal 2: gas drip for burner wallets
npm run dev                      # terminal 3: http://localhost:5173
npx tsx scripts/lumberjack.ts --local   # the independent "4th app"
```

## Deploy to Monad testnet
1. Copy `.env.example` to `.env`. Fill in `DEPLOYER_PRIVATE_KEY` and `FUNDER_PRIVATE_KEY` with **testnet-only** wallets funded from the Monad faucet.
2. `npm run abi && npm run deploy:monad`. This writes `deployments/monadTestnet.json` and `app/.env.local`.
3. Set `VITE_FUNDER_URL` to where `npm run funder` is reachable.
4. Run `npm run build` and host `app/dist`.

## Project map
| Path | What |
|---|---|
| `contracts/WorldCore.sol` | The whole protocol |
| `test/WorldCore.test.ts` | Rules, market atomicity, boss, no-admin check |
| `sdk/` | ABI + thin TypeScript client (viem). It holds no privilege |
| `app/` | Mine It, Forge It, Forge Defense, Dashboard (Vite, multi-page) |
| `scripts/lumberjack.ts` | Independent app: ABI only, no SDK |
| `tools/funder.ts` | Testnet gas drip for burner wallets. Onboarding only, no game power |

## Not done / known limits
- Gameplay skill does not change on-chain yield. A bot calling `gather()` gets the same result as a player, within the same energy and reserve limits. Skill-based rewards need an oracle or proofs. That is out of scope.
- Burner wallets live in localStorage and are testnet-only.
- The gas funder is a centralized convenience. It cannot change game state.
- Not stress-tested on Monad testnet.
