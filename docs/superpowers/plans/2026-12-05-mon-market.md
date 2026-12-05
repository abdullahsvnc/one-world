# MON Pazarı — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Oyuncuların ürettiği eşyaları (demir, odun, kılıç, kazma) MON ile birbirine satabildiği, komisyonu satışı getiren oyunun geliştiricisine giden sahipsiz bir pazar.

**Architecture:** WorldCore'a dokunulmaz. Yeni `MonMarket` kontratı ERC-1155 "push" ile eşyayı emanete alır, `buy` ile MON'u satıcıya ve komisyonu `owed[developer]`'a böler. Ayrı `sdk/market.ts`, yeni `app/market.html`, Mine It satış panelinde Gold/MON seçimi.

**Tech Stack:** Solidity 0.8.28, OpenZeppelin 5.6.1, Hardhat + hardhat-toolbox-viem (chai), viem, Vite, TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-05-mon-market-design.md`

## Global Constraints

- `contracts/WorldCore.sol`, `contracts/IWorldCore.sol`, `sdk/world.ts` **değiştirilmez** (sadece `sdk/abi.ts` yeniden üretilebilir).
- `MonMarket`: sahipsiz, admin yok, pause yok. `FEE_BPS = 250`, `BPS = 10_000`, `constant`.
- Satılabilir eşyalar sadece 1–4 (IRON, WOOD, SWORD, PICKAXE). GOLD (0) reddedilir.
- Arayüz asla `setApprovalForAll` çağırmaz; satış = `world.transfer(market, item, amount, data)`.
- Oyun id'leri asla sabit kodlanmaz; deploy `GameRegistered` olayından okur, arayüz env'den.
- Arayüz metinleri İngilizce (mevcut sayfalar gibi). Sayılar `RULES`'tan, fiyatlar MON (`formatEther`/`parseEther`).
- Arkadaşların dosyalarına dokunulmaz: `app/forge*`, `app/td*`, `app/src/forge*`, `app/src/td*`, `app/dashboard*`, `app/style.css` (stil eklemesi gerekirse `app/market.css`).
- Mevcut 37 test geçmeye devam eder. `npm test` + root ve app `tsc` temiz.
- Branch: `feat/mon-market`. Commit sonuna: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **İlan arada tükendi:** Kullanıcı "Buy"a basmadan önce başkası aldı → kontrat `ListingEmpty`/`BadAmount` ile reddeder; sayfa "Someone bought it first" gösterip listeyi yeniler (Task 5).
2. **MON yetmiyor (fiyat + gas):** Alım öncesi `cost + tahmini gas > bakiye` ise işlem gönderilmez, faucet/funder mesajı gösterilir (Task 5).
3. **Komisyon yuvarlaması:** Çok küçük satışta `cost * 250 / 10000 = 0` → komisyon 0, satıcı tamamını alır, toplamlar tutar (Task 2 testi `tiny sale rounds fee down to zero`).
4. **Ondalık fiyat girişi:** `0.0015` gibi fiyat doğru wei'ye çevrilir; `0`, boş, negatif veya 18'den fazla ondalık reddedilir (Task 3 `parsePrice` testi).
5. **Kendi ilanını almak:** İzinli ve zararsız; satıcı = alıcı olduğunda bakiyeler tutarlı kalır (Task 2 testi `seller can buy own listing`).

---

### Task 1: MonMarket — listeleme, iptal, okuma

**Files:**
- Create: `contracts/MonMarket.sol`
- Test: `test/MonMarket.test.ts`

**Interfaces:**
- Produces:
  - `constructor(IERC1155 world_)` ; `IERC1155 public immutable world`
  - `struct Listing { address seller; uint64 item; uint128 remaining; uint128 pricePerUnit; }`
  - `mapping(uint256 => Listing) public listings; uint256 public nextListingId;`
  - `onERC1155Received(address, address from, uint256 id, uint256 value, bytes data)` — `data = abi.encode(uint256 pricePerUnitWei)`
  - `cancel(uint256 listingId)`
  - `getListings(uint256 from, uint256 count) view returns (uint256[] ids, Listing[] list)`
  - `encodeList(uint256 price) pure returns (bytes)`
  - Events: `Listed(uint256 indexed id, address indexed seller, uint256 item, uint256 amount, uint256 pricePerUnit)`, `Cancelled(uint256 indexed id, uint256 refunded)`
  - Errors: `NotWorld, BadIntent, BadItem, BadAmount, NotSeller, ListingEmpty, BatchNotSupported, WrongPayment, NothingOwed`
  - `ERC165 + IERC1155Receiver + ReentrancyGuard`, `supportsInterface` BountyBoard'daki gibi.

- [ ] **Step 1: Failing testleri yaz** (`test/MonMarket.test.ts`, fixture BountyBoard.test.ts kalıbında: WorldCore + MonMarket deploy, seller `gather([0n])` ×2 → 6 iron; yardımcı `list = (p: bigint) => encodeAbiParameters(parseAbiParameters("uint256"), [p])`)
  - `lists by push and escrows items`: `safeTransferFrom(S, market, IRON, 5n, list(parseEther("0.001")))` → `balanceOf(market, IRON) == 5n`, `listings(0)` = `[S, 1n, 5n, 10n**15n]`, `nextListingId == 1n`, `Listed` olayı.
  - `rejects gold, bad item, zero price, bad data`: GOLD → `BadItem`; `list(0n)` → `BadAmount`; `data = "0x"` → `BadIntent`.
  - `rejects direct calls not from the world`: stranger `market.write.onERC1155Received([...])` → `NotWorld`.
  - `cancel returns remaining items, only seller`: stranger cancel → `NotSeller`; seller cancel → seller iron 6n, `remaining == 0n`, ikinci cancel → `ListingEmpty`.
  - `getListings pages like getOffers`: 2 ilan, `getListings(0n, 10n)` → 2 id; `getListings(1n, 10n)` → 1.
- [ ] **Step 2: Çalıştır, fail olduğunu gör** — `npx hardhat test test/MonMarket.test.ts` → derleme hatası / artifact yok.
- [ ] **Step 3: `contracts/MonMarket.sol`'u yaz** — BountyBoard'un yapısını izle: `msg.sender != address(world)` → `NotWorld`; `data.length != 32` → `BadIntent`; item 1–4; `value>0`, `price>0`, ikisi de `uint128`'e sığar; batch → `BatchNotSupported`. `cancel`: CEI (`remaining = 0` önce), `world.safeTransferFrom(this, seller, item, back, "")`. `buy`/`withdraw` bu task'ta yok.
- [ ] **Step 4: Testleri çalıştır** — `npx hardhat test test/MonMarket.test.ts` → hepsi PASS.
- [ ] **Step 5: Commit** — `git add contracts/MonMarket.sol test/MonMarket.test.ts && git commit -m "feat(market): MonMarket listing by push, cancel, views"`

### Task 2: MonMarket — MON ile alım, komisyon, çekme

**Files:**
- Modify: `contracts/MonMarket.sol`
- Create: `contracts/test/MonRejecter.sol` (sadece test yardımcısı)
- Test: `test/MonMarket.test.ts`

**Interfaces:**
- Consumes: Task 1 kontratı.
- Produces:
  - `buy(uint256 listingId, uint256 amount, uint256 gameId) payable nonReentrant`
  - `withdraw() nonReentrant` ; `mapping(address => uint256) public owed`
  - Events: `Bought(uint256 indexed id, address indexed buyer, uint256 amount, uint256 cost, uint256 indexed gameId, uint256 fee)`, `Credited(address indexed who, uint256 amount)`, `Withdrawn(address indexed who, uint256 amount)`
  - `NO_GAME = type(uint256).max` (public constant) — "komisyon yok" için arayüzlerin göndereceği değer.
  - `MonRejecter`: `receive()` revert eder; `listAt(world, market, item, amount, price)` ile kendi eşyasını push eder (eşyayı önce `gather` ile alır: `IWorldCore(world).gather(0)`), `onERC1155Received` uygular. Ayrıca `reenter` modu: `receive()` içinde `market.buy(...)` dener (revert olursa bütün `receive` revert eder → market tutarı `owed`'a yazar).

- [ ] **Step 1: Failing testleri yaz** (fixture'a: `world.write.registerGame(["Dev Game","x"])` dev hesabından → gameId 0; P = 0.001 MON)
  - `buy moves item and splits MON 97.5/2.5`: buyer `buy([0n, 4n, 0n], { value: 4n*P })` → buyer iron 4n; seller bakiye `+ 4P*9750/10000`; `owed(dev) == 4P*250/10000`; `remaining == 1n`; `Bought` olayı `fee` doğru.
  - `no fee without a valid game id`: `gameId = NO_GAME` ve `gameId = 99n` → seller tam `cost` alır, `owed(dev) == 0`.
  - `wrong payment reverts`: `value = cost - 1n` ve `cost + 1n` → `WrongPayment`.
  - `cannot over-buy or buy cancelled`: `amount = 6n` → `BadAmount`; cancel sonrası → `ListingEmpty`.
  - `tiny sale rounds fee down to zero`: price 1 wei, amount 1 → fee 0, seller +1 wei.
  - `seller can buy own listing`: seller kendi ilanını alır; iron geri gelir, net MON değişimi = -fee - gas.
  - `rejecting seller is credited, buy never blocked`: MonRejecter ilan açar, buyer alır → başarılı, `owed(rejecter) == cost - fee`, `Credited` olayı.
  - `reentrant seller cannot re-enter`: MonRejecter reenter modunda → buy başarılı, tutar `owed`'a, ilan `remaining` tek seferde azalır.
  - `withdraw pays and zeroes`: dev `withdraw()` → bakiye `+owed - gas`, `owed == 0`; tekrar → `NothingOwed`.
- [ ] **Step 2: Çalıştır, fail** — `npx hardhat test test/MonMarket.test.ts` → `buy` yok.
- [ ] **Step 3: `buy` ve `withdraw`'ı yaz** — Sıra: kontroller → `remaining -= amount` → `world.safeTransferFrom(this, msg.sender, item, amount, "")` → komisyon (`gameId < IWorldCore(world).gameCount()` ise `getGame(gameId).developer`'a `owed +=`) → satıcıya `call{value: cost-fee}("")`, false ise `owed[seller] +=` ve `Credited`. `withdraw`: `owed=0` önce, sonra `call`, başarısızsa revert. `world`'ü `IWorldCore` olarak da kullanmak için ikinci immutable ya da cast.
- [ ] **Step 4: Tüm testleri çalıştır** — `npm test` → MonMarket testleri + eski 37 test PASS.
- [ ] **Step 5: Commit** — `git commit -am "feat(market): buy with MON, developer fee, withdraw"` (+ `git add contracts/test/MonRejecter.sol`)

### Task 3: ABI dışa aktarma + `sdk/market.ts`

**Files:**
- Modify: `scripts/export-abi.ts` (ikinci çıktı)
- Create: `sdk/marketAbi.ts` (üretilir), `sdk/market.ts`
- Test: `test/MarketSdk.test.ts`

**Interfaces:**
- Consumes: Task 2 ABI'si. `sdk/world.ts`'ten `World`, `WorldConfig`, `transportFor`, `chainFor`, `revertReason`.
- Produces (`sdk/market.ts`):
  - `export const MARKET_ITEMS = [1, 2, 3, 4] as const`
  - `export function parsePrice(mon: string): bigint` — boş/0/negatif/geçersiz/18+ ondalık → `throw Error("Enter a price above 0")`.
  - `export type MarketListing = { id: number; seller: Address; item: number; remaining: number; price: bigint }`
  - `export function createMarket(cfg: WorldConfig, marketAddress: Address, world: World)` döner:
    - `read.listings(item?: number): Promise<MarketListing[]>` (dolu, fiyata göre artan)
    - `read.myListings(): Promise<MarketListing[]>`
    - `read.owed(who?: Address): Promise<bigint>`
    - `read.devEarnings(fromBlock: bigint): Promise<{ gameId: number; developer: Address; name: string; sales: number; earned: bigint }[]>` — `Bought` olaylarından oyun bazında fee toplamı ve satış sayısı; isim/geliştirici `world.read.games()`'ten.
    - `list(item: number, amount: number, priceMon: string)` → `world.transfer(marketAddress, item, amount, encodeAbiParameters([uint256], [parsePrice(priceMon)]))`
    - `buy(id: number, amount: number, price: bigint, gameId: number)` → `value = BigInt(amount) * price`
    - `cancel(id: number)`, `withdraw()`
    - `watch(onLogs, fromBlock?)` — `world.watchEvents` ile aynı yoklama, market adresi ve `marketAbi` ile.
  - Yazmalar `world.ts`'teki `send` gibi: `estimateContractGas` + `writeContract` + receipt bekle; wallet `cfg.privateKey`'den kendi `createWalletClient`'ı.

- [ ] **Step 1: Failing test** — `test/MarketSdk.test.ts`: `parsePrice("0.0015") == 1_500_000_000_000_000n`; `parsePrice("1") == 10n**18n`; `"0"`, `""`, `"-1"`, `"abc"`, `"0.0000000000000000001"` → throw.
- [ ] **Step 2: Çalıştır, fail** — `npx hardhat test test/MarketSdk.test.ts` → modül yok.
- [ ] **Step 3: `export-abi.ts`'i `MonMarket` → `sdk/marketAbi.ts` (`export const marketAbi`) yazacak şekilde genişlet; `npm run abi` çalıştır. `sdk/market.ts`'i yaz.**
- [ ] **Step 4: Testler + tip kontrolü** — `npm test` PASS; `npx tsc --noEmit` ve `npx tsc --noEmit -p app` temiz.
- [ ] **Step 5: Commit** — `git add scripts/export-abi.ts sdk/marketAbi.ts sdk/market.ts test/MarketSdk.test.ts && git commit -m "feat(sdk): market client"`

### Task 4: Deploy, kayıt, para çekme betiği

**Files:**
- Modify: `scripts/deploy.ts`, `scripts/register-games.ts`, `package.json`
- Create: `scripts/withdraw.ts`

**Interfaces:**
- Consumes: Task 2 kontratı.
- Produces: `app/.env.local` içinde `VITE_MARKET_ADDRESS`, `VITE_MARKET_GAME_ID`, `VITE_MINE_GAME_ID`; `deployments/<net>.json` içinde `monMarket`, `marketGameId`, `mineGameId`.

- [ ] **Step 1: `deploy.ts`** — Yardımcı `registerAndGetId(name, url): Promise<number>`: receipt'ten `parseEventLogs({ abi, eventName: "GameRegistered" })` ile id. Normal akış: World + Board + MonMarket deploy, 4 oyunu kaydet (World Market `${appUrl}/market.html`). `MARKET_ONLY=1` (WORLD_ADDRESS ve mevcut `deployments/<net>.json` gerekir): sadece MonMarket deploy + World Market kaydı; `bountyBoard` ve `mineGameId` mevcut json/registry'den (adı `"Mine It"` olan ilk kayıt). İki akışta da env dosyasına mevcut satırlar + yeni üç satır yazılır.
- [ ] **Step 2: `register-games.ts`** — listeye `["World Market", "market"]` ekle; kayıt yapınca id'yi `deployments` json'a `marketGameId` olarak yaz.
- [ ] **Step 3: `scripts/withdraw.ts` + `package.json`** — `"withdraw": "hardhat run scripts/withdraw.ts"`; `--network` ile. Deploy cüzdanının `owed`'unu, bakiyesini yazdırır, `owed>0` ise `withdraw()`, sonra yeni bakiye. `owed==0` ise "Nothing to withdraw" ve exit 0.
- [ ] **Step 4: Yerelde doğrula** — Hardhat node yeniden başlat, `npm run deploy:local` → çıktıda `MonMarket: 0x…`, `.env.local`'de `VITE_MARKET_GAME_ID=3`, `VITE_MINE_GAME_ID=0`. Sonra `MARKET_ONLY=1 WORLD_ADDRESS=<aynı> npm run deploy:local` → yeni market, `VITE_MARKET_GAME_ID=4`. `npx hardhat run scripts/withdraw.ts --network localhost` → "Nothing to withdraw".
- [ ] **Step 5: Commit** — `git commit -am "feat(deploy): MonMarket deploy, market-only mode, withdraw script"` (+ `git add scripts/withdraw.ts`)

### Task 5: Pazar sayfası

**Files:**
- Create: `app/market.html`, `app/src/market.ts`, `app/market.css` (gerekirse)
- Modify: `app/vite.config.ts` (`input.market`), `app/src/vite-env.d.ts` (yeni env tipleri), `app/src/common.ts` (`CONFIG`'e `market`, `marketGameId`, `mineGameId`; `playerMarket()` ve `readOnlyMarket()` yardımcıları), `app/index.html` (World Market kartı)

**Interfaces:**
- Consumes: Task 3 `createMarket`, `parsePrice`, `MarketListing`; Task 4 env değişkenleri; `common.ts` `playerWorld`, `ensureGas`, `act`, `toast`, `mountHud`, `short`.
- Produces: `playerMarket(world: World)` ve `CONFIG.marketGameId: number`, `CONFIG.mineGameId: number` (Task 6 kullanır).

- [ ] **Step 1: Sayfayı spec 7.4 taslağına göre kur** — Eşya sekmeleri (Iron/Wood/Sword/Pickaxe), ilan tablosu (ucuzdan pahalıya, adet girişi + Buy), Sell formu (eşya, adet, MON fiyat), My listings (Cancel), Pending payout (sadece `owed>0`), **Developer earnings** tablosu (`devEarnings(CONFIG.deployBlock)`: oyun adı, kısa adres, satış, MON), canlı akış (`watch`). HUD üstte MON bakiyesiyle.
- [ ] **Step 2: Hata durumları** — Buy öncesi `cost + 0.02 MON > bakiye` → işlem gönderme, toast: `"Not enough MON. Get some from the faucet."` (testnet) / `"Not enough MON."` (yerel). `ListingEmpty`/`BadAmount` revert → toast `"Someone bought it first"` + listeyi yenile. Alımda `gameId = CONFIG.marketGameId`.
- [ ] **Step 3: Home kartı** — `app/index.html` oyun kartlarına `market.html` linkli "🏪 World Market" kartı (mevcut `.panel.game` yapısıyla).
- [ ] **Step 4: Tip + build** — `npx tsc --noEmit -p app` temiz; `npm run build` başarılı ve `dist/market.html` var.
- [ ] **Step 5: Commit** — `git add app/market.html app/src/market.ts app/vite.config.ts app/src/vite-env.d.ts app/src/common.ts app/index.html && git commit -m "feat(app): World Market page"`

### Task 6: Mine It — MON ile sat

**Files:**
- Modify: `app/mine.html:90-93`, `app/src/mine.ts:218-243`

**Interfaces:**
- Consumes: `playerMarket(world)` (Task 5), `market.list(item, amount, priceMon)` (Task 3).

- [ ] **Step 1: Para birimi seçimi** — Satış paneline `🪙 Gold / ◆ MON` geçişi (varsayılan MON). MON'da fiyat inputu `step="0.0001"`, varsayılan `0.001`, birim etiketi `MON each`; Gold'da eski `min=1` tam sayı ve `🪙 each`.
- [ ] **Step 2: Sell davranışı** — MON: `act("List", () => market.list(item, amt, priceStr), refreshHud)`, başarıda `toast("Listed for MON on the World Market")` + "View →" linki `market.html`. Gold: mevcut `createOffer` akışı değişmeden.
- [ ] **Step 3: Tip + build** — `npx tsc --noEmit -p app`, `npm run build` temiz.
- [ ] **Step 4: Commit** — `git commit -am "feat(mine): sell for MON"`

### Task 7: Uçtan uca doğrulama + belgeler

**Files:**
- Modify: `INTEGRATION.md`, `PROGRESS.md`, `README.md` (Run locally listesine `npm run withdraw`), `TEAM.md` (sdk listesine `sdk/market.ts`)

- [ ] **Step 1: Yerel stack'i temiz başlat** — node, `npm run deploy:local`, funder, `npm run dev`.
- [ ] **Step 2: Tarayıcıda demo akışı** (iki ayrı tarayıcı profili / incognito = iki burner):
  1. A: `mine.html`'de 6+ demir topla, 5 demiri 0.002 MON'dan MON ile listele.
  2. B: `market.html` → Iron sekmesinde ilan görünür, 3 tane al.
  3. Beklenen: B'de 3 demir; A'nın MON'u `+0.00585`; Developer earnings'te "World Market" satırı `0.00015 MON · 1 sale`; ilan `2 left`.
  4. A: Cancel → 2 demir geri.
  5. `npx hardhat run scripts/withdraw.ts --network localhost` → `0.00015` çekilir, tablo "earned" düşmez.
  6. Konsolda hata yok.
- [ ] **Step 3: Belgeler** — `INTEGRATION.md`'ye kısa "MON market: how a game earns the 2.5% fee" bölümü (gameId'yi `buy`'a geçir; `owed` + `withdraw`). `PROGRESS.md` durum notu.
- [ ] **Step 4: Son kontrol** — `npm test` tümü PASS, `npx tsc --noEmit`, `npx tsc --noEmit -p app`, `npm run build`.
- [ ] **Step 5: Commit** — `git commit -am "docs: MON market integration and progress"`
