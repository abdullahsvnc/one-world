# Mine It rebuild: brief (core team, branch feat/mine-game)

Owner files ONLY: app/mine.html, app/src/mine*.ts. Do not edit other games, app/style.css, app/src/common.ts, sdk/, contracts/. Page styles inside mine.html. Keep the "← Back" button in the header.

Keep the existing chain logic of app/src/mine.ts: clicks per region batched into ONE gatherBatch tx after FLUSH_AFTER_MS; flushes serialized; energy predicted locally and corrected from chain.

Core loop: spend energy on regions -> iron / wood (chain decides yield) -> sell to smiths on the market.
- Chain calls only: gather(region, times), read.energy(), read.regions(), read.pickaxeWear(), read.inventory(), createOffer(item, amount, price), watchEvents.
- 8 regions: 0-3 iron (IRON_REGIONS), 4-7 wood (WOOD_REGIONS). Reserve REGION_MAX_RESERVE, regrows every REGION_REGEN_SECONDS. Show reserve as ore / trees that shrink and regrow.
- Energy = stamina bar (ENERGY_CAP, +1 per ENERGY_REGEN_SECONDS).
- Pickaxe: PICKAXE_YIELD instead of BASE_YIELD, wears out; show read.pickaxeWear().
- Yield float comes from the gather event in the receipt, never a local guess. Pending: "×N sending…".
- BossDefeated event -> all regions refill: show "Regions refilled by fighters".
- Sell panel: iron / wood, default price 1. Link to Forge It ("smiths buy here").
- All numbers from RULES. Stranger text via textContent.

Art (match Forge Defense, app/src/td3d.ts): three.js, MeshToonMaterial + gradient map, inverted-hull ink outlines, chunky cartoon shapes. Island seen from above at an angle: grey/blue rocky hills with ore veins on the left (iron), green pine forest on the right (wood). A small miner walks to the clicked region and swings pickaxe/axe. Daylight palette, parchment UI cards, "Trebuchet MS" 900 headings. Juice: rock/wood chips per click, small shake, "+6 iron" floats on confirm, depleted region greys out and regrows. WebAudio sounds (clink, chop, coin), no files. Copy helpers from td3d.ts into own file; do not import/edit td files. If 3D fails within 30 min, 2D canvas with same palette. Chain logic first.

Checks before push: npm test, npx tsc --noEmit -p app/tsconfig.json, npx tsc --noEmit, npm run build. Local test: npm run deploy:local (Hardhat node), click a region 5x -> one gatherBatch tx -> inventory and reserve update.

## Working state (2026-12-05)
- Working clone: C:/Users/ABDULL~1/AppData/Local/Temp/claude/s/002746861906/scratchpad/pr1 (git, branch feat/mine-game from main 4465683). Desktop\MonadBlitz is NOT a git repo: do not work there.
- Live site: https://one-world-ten.vercel.app (Vercel deploys main on push). Push to main directly is OK for the core team (user approved pushing main this session).
- Deadline: ~1 hour from 2026-12-05 ~12:40 UTC. Balancing is postponed; main features first.
- Friend (Arkadas 1) builds Forge It on feat/forge-game; do not touch forge/td files.
- 2026-12-05: Mine It rebuilt (app/mine.html, app/src/mine.ts, app/src/mine3d.ts). Tested on a local Hardhat node: 5 swings = 1 gatherBatch tx (nonce +1), yield float from receipt, listing works. Not tested: BossDefeated banner (needs a boss kill). Next: balancing, then polish.
