# One World — progress file (source of truth across compacts)

## Context
- Monad Blitz hackathon. Rubric: Execution 24, On-chain necessity/Monad fit 20, Community vote 20, Problem&promise 16, Originality 12, Presentation 8.
- User (Turkish, STE style: short sentences, result first, tables). Game developer. Wants honest critique.
- User's latest ask (2026-12-05): act as ORCHESTRATOR, build a SOLID FOUNDATION that external games can integrate; do research (economy + technical); ~3 hours; make a 3-hour plan and execute fast.

## Decisions so far
- Product: ownerless shared game economy protocol. Demo = 3 games (Mine It, Forge It, The Great Forge/battle) + dashboard + independent "lumberjack" bot (ABI only) as 4th app.
- Pitch framing: our company is the FIRST DEVELOPER, not the owner. Protocol open + permissionless.
- Trust model: contract NEVER trusts a game's claim. Resources enter only via on-chain rules (gather energy+reserve, capped gold budgets). "A game can lie, it cannot make the world lie." Games reward players only from their own pocket.
- Openness: items move to a token standard so third-party CONTRACTS can hold items. Default plan ERC-1155 (OZ 5.6.1 installed) with gold transferable. Research agent compares ERC-1155 vs ERC-6909 (per-id allowances) — apply its recommendation if clearly better and buildable in time.
- Safety: "don't approve, push" pattern: our UIs never ask setApprovalForAll; third-party contracts accept pushes (safeTransferFrom with data). Use OZ internal `_update` (no receiver callbacks) for gather/craft/market/boss mints/burns/escrow → no reentrancy surface in core.
- Separate gold budgets: starter (new players) vs boss rewards, so late joiners are never stuck at 0 gold.
- Permissionless game registry `registerGame(name,url)` (discovery only; shown on dashboard).
- BountyBoard example contract = third-party contract adding buy orders (feature core lacks), push pattern.
- Demo ideas: "cheater client" script (all cheats revert on-chain) + "hileli Mine It kopyası" showing +30 while chain gives +3.
- Battle game → real mini game (tower-defense-like) is LATER, not in this 3h foundation block.

## Design principle: stay open to new games (user, 2026-12-05)
- The structure must stay flexible: different kinds of games must be able to plug in. Security rules must not close that door.
- One invariant: only the world creates raw value (gather + capped gold budgets). Games move and transform value freely.
- Extension paths (documented in INTEGRATION.md 3.D): existing actions; own contract via push; game-scoped items backed by world items; skill rewards from a game-held, player-funded pool.
- Known limit: a new raw resource needs a new WorldCore version (rules are constants). Idea for v3 (not decided): a permissionless recipe registry that only transforms existing items.

## 3-hour plan (started ~now)
| Time | Step |
|---|---|
| 0:00–0:15 | Research agents launched (Monad constraints, prior art + ERC-1155 vs 6909, economy simulation in `research/`). Progress file. Compact. |
| 0:15–1:15 | Contract v2: IWorldCore (already drafted at contracts/IWorldCore.sol — align with impl), token layer, split budgets, registry, VERSION. Update tests (13 existing) + new tests (transfer, push pattern, registry, budgets, uri). |
| 1:15–1:35 | BountyBoard example + tests; cheater-client tests. |
| 1:35–1:55 | Apply research: economy constants from simulation; Monad specifics (gas limit, getLogs range, hot slots). |
| 1:55–2:25 | SDK + apps + dashboard (games registry list) + lumberjack registers itself. `npm run abi`. Re-run local e2e in browser. |
| 2:25–2:45 | INTEGRATION.md for external devs; cheater script; Monad testnet deploy + Sourcify verify (needs user's testnet keys in .env — user must enter them; never enter keys ourselves). |
| 2:45–3:00 | Update architecture doc (Claude Doc) + README. Buffer. |

## Status (updated after step 2)
- DONE step 2: WorldCore v2 = `ERC1155, IWorldCore` (OZ 5.6.1). Internal moves via `_update` (no callbacks). Escrow held by the contract itself; direct safeTransfer into WorldCore reverts (no receiver). Gold transferable. Split budgets (starter / reward). registerGame/gameCount/getGame. VERSION "2.0.0", name/symbol, on-chain data-URI `uri()`, supportsInterface(IWorldCore). IWorldCore now also has joined() and damageDealt().
- DONE economy constants from research/sim.mjs (tuned set): energy 20 @ 1/5s, starter 40, reserve 300 @ 1/2s (partial tick kept), sword 10 iron + 2 wood, boss 5500 (x1.5), reward 16/sword, budgets starter 4000 (sim said 2500; raised for ~100 audience players, untested) / reward 12500. Sim = scripted players, NOT play-tested.
- sdk/rules.ts mirrors constants; a test fails on mismatch. Apps read RULES (HUD, bars, texts). SDK: goldLeftToday -> {starter, reward}, games(), registerGame(), transfer() (push pattern).
- 21 tests pass; root + app tsc clean; vite build OK. Browser e2e NOT re-run on v2 yet (local node still has v1 or is dead: redeploy with `npm run deploy:local`).

## Repo
- GitHub (private): https://github.com/abdullahsvnc/one-world , branch main. TEAM.md = team guide (roles, frozen interface, open questions). Friends need collaborator access (usernames pending).

## Status (updated after steps 3-5)
- DONE BountyBoard (contracts/examples/BountyBoard.sol): third-party buy orders by PUSH (safeTransferFrom + data = abi.encode(uint8 kind, a, b); POST=1 gold->(item, amount), FILL=2 item->(bountyId)). Only accepts calls from the world (NotWorld), CEI + nonReentrant, batch refused, cancel refunds. 5 tests.
- DONE test/Cheats.test.ts (6 demo-friendly attacks incl. raw mint() call and 102-wallet sybil farm capped at STARTER_DAILY_CAP). Total 32 tests pass.
- DONE deploy.ts also deploys BountyBoard + registers Mine It / Forge It / The Great Forge (APP_URL env, default localhost) + writes VITE_BOARD_ADDRESS. Lumberjack registers itself once. Dashboard: games panel (HTML-escaped stranger text), registry feed, swords destroyed from TransferSingle burns, both budgets.
- DONE browser e2e on local v2: mine 12 iron -> buy 5 wood from bot -> forge sword -> boss 5500->5475, gold 35->51 -> dashboard all correct, no console errors.
- Default prices: iron/wood 1, sword 16 (sim). 
- NOT DONE: per-function gas limits (needs testnet measurement after deploy; Monad cold access costs differ from Hardhat), fallback RPC in SDK, BountyBoard UI (none; contract + tests only).

## DONE: gas optimization + redeploy (2026-12-05, WorldCore v2.1.0)
- Contract: `gatherBatch(region, times)` (gather = batch of 1; IWorldCore additive, so interfaceId changed). Player state packed in one slot (`struct Player {energy,lastTs,pickaxeWear,joined}`); views joined()/pickaxeWear()/energyOf() kept. Loop moved to `_runGather` (stack too deep; no viaIR so verification stays simple).
- Tests: 37 pass (32 old + 5 in test/GatherBatch.test.ts: batch == singles in one block, one event, pickaxe breaks mid-batch, partial reserve, energy/zero/region reverts).
- Gas local (scripts/measure-gas.ts, old -> new): first gather 178k -> 157k, gather w/ pickaxe 72k -> 48k, buy(first) 148k -> 126k, craft/createOffer/attackBoss +0.3k. 5 single gathers 243k vs gatherBatch x5 48k, x10 50k.
- Gas TESTNET (scripts/measure-gas-testnet.ts, estimate == used): first gather 177k (was 205k), gather 73k (was 80-89k), gatherBatch x5 75k, x10 86k, craft 95k, attackBoss 122k. => 5 clicks ~0.0077 MON instead of ~0.04 MON.
- SDK `gather(region, times=1)` -> gatherBatch when times>1. Mine It (app/src/mine.ts) collects clicks per region, flushes after 1.5 s idle or when energy is used up; flushes run one at a time and clamp to on-chain energy.
- Browser e2e on testnet: 5 clicks on region 0 -> ONE Gathered event (15 iron), energy 20 -> 15, +40 starter gold.
- New script: scripts/verify-monadscan.ts (devnads /v1/verify, reads deployments/monadTestnet.json). Sourcify: `npx hardhat verify --network monadTestnet <addr> [world]`.

## Hosting (LIVE 2026-12-05): https://one-world-ten.vercel.app/
- Vercel project imported by the user from abdullahsvnc/one-world (auto-deploys main). App + gas drip function api/drip.ts on the same origin (/api/drip). FUNDER_PRIVATE_KEY set in Vercel env.
- Drip rule (stateless): send FUNDER_DRIP_MON only if balance < FUNDER_REFILL_BELOW_MON (0.1); client asks when < 0.05 MON. Drain by many fresh wallets is possible (testnet MON only).
- Live checks passed: GET /api/drip 405, bad address 400; bundle uses world 0x2914...; fresh burner -> drip 200 -> 4 iron clicks = 1 tx (12 iron) + 1 wood -> sword -> boss 5475->5450 (+16 gold) -> dashboard shows feed + 3 games.
- Games REGISTERED on the v2.1 world (ids 0-2, by deployer): Mine It / Forge It / The Great Forge at https://one-world-ten.vercel.app/<page>.html. scripts/register-games.ts now skips URLs already registered.
- Funder 8.37 MON, deployer 0.14 MON after a 0.1 top-up from the funder (2026-12-05).
- After a fresh pre-demo redeploy: commit new app/.env.production (Vercel rebuilds), then re-run register-games.ts against the new world.

## TESTNET DEPLOYMENT (live, verified)
- v2.1.0: WorldCore 0x291485b3920a935487622d49c8d008b078b504e4 (block 85508743), BountyBoard 0xa70e23d208a37c9df06b5899439240971881e4a4. Verified on MonadVision (Sourcify full match) AND Monadscan (devnads). deployments/monadTestnet.json, app/.env.production updated.
- Old v2.0.0 world 0x2c3b2183e971d7e6d7817019cdcb28a9ec2a7a14 is abandoned (still on chain, nothing points to it).
- Deploy cost: WorldCore 3.18M gas + BountyBoard 0.85M gas = ~0.41 MON. Deployer now ~0.04 MON: top it up (e.g. from the funder) before the pre-demo fresh redeploy.
- Monad quirks hit: (1) hardhat-viem sendDeploymentTransaction fails (getTransaction null while pending) -> deploy.ts uses raw deploy + receipt; WORLD_ADDRESS env reuses an existing world. (2) Public RPCs (testnet-rpc.monad.xyz, monadinfra) returned 429 to our IP quickly; Ankr OK. SDK + funder now use viem fallback [ankr, monad, monadinfra] and multicall batching for reads. (3) funder bug fixed: failed send no longer marks address as served.
- Browser e2e ON TESTNET passed: drip 0.5 MON -> 12 iron + 3 wood -> sword -> boss 5475->5450 (+16 gold) -> dashboard correct.
- OPEN: hosting (app + funder need public URLs for phones/QR); funder MON budget (~15 MON for 30 players; funder has ~0.5 MON now).

## Testnet wallets + gas economics (2026-12-05)
- scripts/new-wallets.ts created deployer 0xf7FeE4FFABDD9fc4A893B825556624d81163080a and funder 0x95d64654Cf4A631d47959C315d380d72d023d408 (keys only in git-ignored .env). Each got 1 MON from devnads faucet API.
- devnads Agents API (https://devnads.com/agents, community site, source github.com/portdeveloper/monad-agents-api): POST https://agents.devnads.com/v1/faucet {chainId:10143,address} = 1 MON; limits 10/day/address, 50/day/IP, 200/day/ASN. Also /v1/verify (Sourcify + Monadscan in one call) = fallback to hardhat verify.
- VERIFIED: an EOA with <10 MON can send value (funder 1 MON -> 0.01 MON transfer succeeded). Reserve rule does not block the funder.
- Testnet base fee 100 gwei (+2 priority) => ~102 gwei. Local gas: first gather 178k, gather 50-72k, craft 70k, createOffer 125k, buy(first) 148k, attackBoss 94k, registerGame 117k (scripts/measure-gas.ts). => ~0.005-0.018 MON per action; Monad cold access may be higher.
- CONSEQUENCE: FUNDER_DRIP_MON 0.05 = only ~5-8 actions per player. Need ~0.5 MON per player (~60 actions) => 30 players ~15 MON. Sources: devnads faucet (10/day/address), faucet.monad.xyz, organizers.

## Research findings (agents done)
- Monad: charges GAS LIMIT (verified docs) -> SDK must set tight per-function gas (measure + ~15%). 300 ms blocks, finality 2 blocks. getLogs testnet limit undocumented -> keep 100-block chunks. Public RPC 20 rps (per IP unknown) -> fallback RPCs rpc-testnet.monadinfra.com, rpc.ankr.com/monad_testnet. Reserve balance 10 MON rule: test a burner with ~0.1 MON before demo (unverified behaviour). Nonces: track locally (viem nonceManager). Verify: sourcify apiUrl https://sourcify-api-monad.blockvision.org, browserUrl https://monadvision.com, bytecodeHash "ipfs". Hot slots (boss hp, budgets, nextOfferId) only cause re-execution, still correct.
- Token: ERC-1155 recommended over 6909 (wallet/explorer display of 6909 unproven). Never ask setApprovalForAll in our UIs; push with data.
- Economy: old params broke (warriors lost gold per sword). Sybil wallets remain the real threat (10 bots ~55% dmg); mitigation is off-chain (fresh deploy for demo, funder allowlist). Redeploy a fresh world right before the demo (budgets + boss reset).

## Team split (user asked; proposed, awaiting user decision)
- Me+user: contract/SDK/deploy (critical path). Friend 1: battle mini game (tower defense) using only attackBoss/buy/inventory. Friend 2: pitch, demo script, dashboard visuals, "cheating Mine It copy" frontend.
- Needs a GitHub repo to share; not created yet (needs user OK to push).

## Current code state (all in this folder)
- contracts/WorldCore.sol: v1, custom balance mapping `_bal`, single gold budget (DAILY_GOLD_CAP 20000), no registry, no ERC-1155. 13 tests passing (test/WorldCore.test.ts).
- contracts/IWorldCore.sol: DRAFT for v2 (library Items, structs Offer/Game, events incl GameRegistered, errors incl BadGameInfo, functions incl registerGame/gameCount/getGame, goldLeftToday returns (starterLeft, rewardLeft)). Not yet implemented by WorldCore → compile will still pass (unused file) but WorldCore must `is IWorldCore` in v2.
- sdk/abi.ts (generated by scripts/export-abi.ts), sdk/world.ts (viem client, burner, revertReason, watchEvents polling getLogs in 100-block chunks).
- app/: Vite multi-page (index, mine, forge, battle, dashboard), src/common.ts (CONFIG from VITE_ env, burner key in localStorage 'oneworld.burner', ensureGas via funder, act() returns bool, mountHud hardcodes 30 energy / 20 pickaxe uses → update if constants change).
- scripts/deploy.ts (writes deployments/<net>.json + app/.env.local), scripts/lumberjack.ts (ABI only; --local uses Hardhat test account #8), tools/funder.ts (--local uses Hardhat account #9).
- hardhat.config.ts: monadTestnet chainId 10143, solc 0.8.28 cancun, optimizer 200. No sourcify config yet. Monad docs: sourcify apiUrl https://sourcify-api-monad.blockvision.org, browserUrl MonadVision; `npx hardhat verify <addr> --network monadTestnet`.
- .claude/launch.json: "app" (vite :5173), "funder-local" (:8787). Local hardhat node was started via bash in background earlier (may be dead after compact; restart with `npx hardhat node`).
- tsconfig: root includes artifacts/**/*.d.ts; app/tsconfig.json separate. `npx tsc -p app/tsconfig.json` and `npx tsc --noEmit -p tsconfig.json` both clean at v1.

## Architecture doc (Claude Doc)
- URL: https://claude.ai/artifact/7fm9v2qNei6bWD2d1FotNN ; container {"kind":"project","id":"36004e4f-90fc-4be8-90da-1ebd7a7bf693"}; body node bf401082-df58; tab file ea9f8f7e-98f7; diagram widget d31f63e1-7054; last rev 12.
- Has "Kesin olanlar ve varsayımlar" table — update statuses when things become real. User wants uncertain parts clearly marked so other AIs don't treat them as fixed.
- Open comment asks user: gold transferable or only items? (no answer yet; default = transferable for third-party contracts).

## Rules to keep
- Never enter private keys. Testnet-only keys go in .env by the user.
- Report honestly: what was verified vs not.
- After task: set self-tune effort/model back to default if changed (not changed so far).

## Pitch Q&A (user-approved answers)
- docs/jury-qa.md holds approved jury answers. First one: "isn't paying a fee for every click unrealistic?" CORRECTED (user found the flaw): creating value (gather, drops, rewards) MUST stay on-chain under contract rules, batched as actions never results; moving value (trade, transfer, craft, boss burn) on-chain; only movement/animation/combat visuals/scoring off-chain. Never say "only ownership changes go on-chain". Cost drops, not zero: cost is traded for security. Open weakness: demand for cross-game ownership not proven.

## REMINDER before production / demo: fund the funder (user decision 2026-12-05)
- User decided: request testnet MON near the production stage, not now. REMIND THE USER before going live / before the demo.
- QR flow: scan QR -> site makes a burner wallet -> funder drips MON -> player plays. Cost is per TX, not per click (v2.1 batches clicks): ~0.0075-0.018 MON per tx; 5 clicks in Mine It = 1 tx ~0.008 MON.
- Recommended FUNDER_DRIP_MON = 0.2 (~15-25 txs = many more clicks with batching; enough for a 2-3 min booth test). 50 players ~ 10 MON; at 0.5 drip ~ 25 MON.
- Funder address: 0x95d64654Cf4A631d47959C315d380d72d023d408 (balance: see UPDATE line below).
- Sources: 1) organizers (ask for 20-30 testnet MON), 2) devnads faucet 10 MON/day/address, 3) faucet.monad.xyz. Do NOT farm the faucet with many new wallets (abuse detection).
- Vercel: FUNDER_PRIVATE_KEY only in Production (not Preview), marked Sensitive if available.
- UPDATE 2026-12-05: user got test MON. Funder balance 8.37 MON (checked on chain) = ~41 players at 0.2 drip, ~16 at 0.5. Deployer 0.14 MON (enough for registering games). Re-check before demo; top up only if more players expected. A fresh pre-demo redeploy needs ~0.41 MON on the deployer (WorldCore 3.18M + BountyBoard 0.85M gas) + ~0.04 for registering games: move ~0.35 MON from the funder to the deployer first.

## Status (2026-12-05, Forge Defense replaces The Great Forge)
- Forge Defense (td.html, PR #1) merged and linked from the hub. The Great Forge removed: battle.ts deleted, battle.html now only redirects to td.html, because the permanent on-chain registry entry (id 2, "The Great Forge") points there.
- deploy.ts / register-games.ts now register "Forge Defense" -> td.html. NOT yet registered on testnet: run `APP_URL=https://one-world-ten.vercel.app npx hardhat run scripts/register-games.ts --network monadTestnet` (needs the deployer key in .env; skips games already registered).
- Every page has a "← Back" button to the hub.
