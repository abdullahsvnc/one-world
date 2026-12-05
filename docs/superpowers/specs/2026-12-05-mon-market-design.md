# MON Pazarı — Tasarım

Tarih: 2026-12-05 · Durum: taslak, onay bekliyor

**Konuşmada verilen kararlar (kullanıcı):** sadece üretilen eşyalar satılır, gold satılmaz · doğrudan takas yok · ayrı pazar sayfası (seçenek A) · komisyon satışı getiren oyunun geliştiricisine · emanetli gönder-listele kontratı · geliştirici kazançları herkese açık tablo, çekme terminalden.

**Benim kararlarım (kontrol et):** komisyon %2.5 ve sabit · `msg.value` tam eşit olmalı, para üstü yok · satıcıya ödeme doğrudan, başarısızsa birikir; komisyon her zaman birikir · geçersiz `gameId` = komisyon yok · Mine It'te varsayılan para birimi MON · oyun id'leri olaydan okunur, sabit kodlanmaz · `MARKET_ONLY` ile var olan dünyaya ekleme.

## 1. Amaç ve neden

Oyuncular ürettikleri eşyaları (demir, odun, kılıç, kazma) birbirine **MON** ile satabilsin.

Neden: Jüriye "gerçek değer zincirde dolaşıyor" demek. Ekonomiyi insanların ürettiği şeyler taşır. Fiyatı oyuncular belirler. Hiç kimse, ne biz ne de kontrat, MON basmaz.

Para akışı: Alıcı MON öder. Satıcı parayı alır. Satışı getiren oyunun geliştiricisi küçük bir komisyon alır. Para sadece oyuncular arasında el değiştirir.

Pitch cümlesi: *"Ekonominin sahibi yok, ama ona değer katan herkes kazanıyor. Biz de onlardan biriyiz."*

## 2. Hedefler

- Yeni bir `MonMarket` kontratı: eşya ↔ MON, sabit fiyatlı ilan, kısmi alım, iptal.
- Satışı getiren oyunun geliştiricisine sabit komisyon.
- Yeni sayfa `app/market.html`: ilanlar, satın alma, kendi ilanlarım, kazançlarım.
- Mine It satış panelinde "MON ile sat" seçeneği.
- Testler, SDK, deploy betiği güncellemesi.

## 3. Hedef olmayanlar

- **Gold MON'a satılamaz.** Başlangıç altını bedava. Satılabilirse "bedava altını toplayıp MON'a çevir" açığı oluşur.
- Eşya ↔ eşya doğrudan takas yok. MON ortak para olduğu için gerek yok. İleride ayrı bir kontratla eklenebilir.
- Alım emirleri ("şu fiyattan 10 demir alırım") yok. BountyBoard bunu gold için zaten gösteriyor.
- Forge It ve Forge Defense gold ile çalışmaya devam eder. Arkadaşların dosyalarına dokunulmaz.
- Dashboard'a MON metrikleri bu iş kapsamında yok. Arkadaş 2 sonra ekleyebilir.
- Bot ve hile önlemleri bu iş kapsamında yok. Testnet demosu için kabul edilen risk.

## 4. Kesinlikle olmaması gerekenler

- Kontratın sahibi, admin'i, durdurma düğmesi veya değiştirilebilir oranı olması. Bu "sahibi yok" iddiasını bozar.
- Arayüzün oyuncudan `setApprovalForAll` istemesi. Projenin kuralı "onaylama, gönder".
- Bir satıcının ya da geliştiricinin parayı alamaması yüzünden alımın kilitlenmesi.
- WorldCore'a veya `IWorldCore`'a dokunmak. İkisi de değişmez, dondurulmuş.

## 5. Kısıtlar

- WorldCore değişmez. Eşyalar ERC-1155. Push için `safeTransferFrom(from, to, id, amount, data)` kullanılır. WorldCore'un kendi içi `_update` ile çalışır, ama dışarıya `safeTransferFrom` alıcı callback'ini çağırır.
- Oyun kaydı herkese açık: `registerGame(name, url)`, `getGame(id).developer`.
- Oyuncular tarayıcıda burner cüzdan kullanıyor (`localStorage`). Funder'ın verdiği 0.5 MON (`FUNDER_DRIP_MON`) hem gas hem harcama için kullanılabilir.
- Hackathon zaman baskısı var. Basit ve denetlenebilir kod tercih edilir.

## 6. Değerlendirilen yollar

| Yol | Özet | Karar |
|---|---|---|
| **A. Gönder-listele (emanet)** | Satıcı eşyayı `safeTransferFrom` ile kontrata gönderir, fiyat `data` alanında. Alıcı `buy` ile MON öder. Takas tek işlemde olur. | **Seçildi.** BountyBoard ile aynı model, onay gerekmez, ilan her zaman gerçekten karşılıklı. |
| B. Onaylı, emanetsiz, imzalı ilanlar | Eşya satıcıda kalır, pazara `setApprovalForAll` verilir. | Elendi. Onay kuralını bozar. Satıcı eşyayı harcarsa ilan bayatlar. |
| C. BountyBoard'u MON'a genişletmek | Tek kontrat hem gold hem MON. | Elendi. BountyBoard bir "üçüncü taraf örneği" olarak kalmalı. İki iş birbirine karışır. |

Komisyon için de üç seçenek konuşuldu: hazine cüzdanı, satışı getiren oyun, dünyaya geri dönen havuz. **Satışı getiren oyunun geliştiricisi** seçildi. Sebebi: sahipsizlik iddiası korunur ve oyun yapan herkes kazanır.

## 7. Tasarım

### 7.1 Kontrat: `contracts/MonMarket.sol`

Sahipsiz, değişmez, `ERC165 + IERC1155Receiver + ReentrancyGuard`. Constructor'a sadece `world` adresi verilir.

**Sabitler**
- `FEE_BPS = 250` (%2.5), `BPS = 10_000`. Değiştirilemez.
- Satılabilen eşyalar: `IRON`, `WOOD`, `SWORD`, `PICKAXE` (1–4). `GOLD` (0) reddedilir.

**İlan açma (push)**
- Satıcı: `world.safeTransferFrom(satıcı, market, item, amount, abi.encode(pricePerUnitWei))`.
- `onERC1155Received` kontrolleri:
  - `msg.sender == world`, değilse `NotWorld`.
  - `data.length == 32`, değilse `BadIntent`.
  - Eşya 1–4 arası, değilse `BadItem`.
  - `amount > 0` ve `price > 0`, değilse `BadAmount`.
  - `amount` ve `price` `uint128`'e sığmalı.
- Kayıt: `Listing { address seller; uint64 item; uint128 remaining; uint128 pricePerUnit; }`, `nextListingId++`.
- Olay: `Listed(id, seller, item, amount, pricePerUnit)`.
- Batch gönderim reddedilir: `BatchNotSupported`.

**Satın alma**
- `buy(uint256 listingId, uint256 amount, uint256 gameId) payable`
- Kontroller:
  - İlan boş değil, değilse `ListingEmpty`.
  - `0 < amount <= remaining`, değilse `BadAmount`.
  - `msg.value == amount * pricePerUnit`, tam eşit olmalı, değilse `WrongPayment`. Para üstü verilmez, böylece iade kodu da olmaz.
- Komisyon:
  - `gameId < world.gameCount()` ise: `fee = cost * FEE_BPS / BPS`, alıcı `getGame(gameId).developer`.
  - Değilse (örneğin `type(uint256).max`): komisyon yok, `fee = 0`, satıcı tamamını alır.
- Sıra (önce durum, sonra transfer, CEI): `remaining -= amount`, ardından eşya alıcıya (`world.safeTransferFrom(market, msg.sender, item, amount, "")`), sonra para dağıtılır.
- Para dağıtımı:
  - Satıcıya `cost - fee` doğrudan `call` ile gönderilir. `call` başarısız olursa tutar `owed[seller]`'a yazılır. Bir satıcı alımı kilitleyemez.
  - Komisyon her zaman `owed[developer]`'a birikir. Gas az kalsın ve geliştirici kontratı alımı kilitleyemesin diye.
- Olay: `Bought(listingId, buyer, amount, cost, gameId, fee)`.

**İptal**
- `cancel(listingId)`: sadece satıcı (`NotSeller`). Kalan eşya satıcıya geri döner. Olay: `Cancelled(id, refunded)`.

**Çekme**
- `withdraw()`: `owed[msg.sender]` sıfırlanır, MON `call` ile gönderilir. Başarısız olursa revert edilir. Olay: `Withdrawn(who, amount)`.

**Okuma**
- `getListings(from, count)`: WorldCore'daki `getOffers` ile aynı şekilde, id ve ilan listesi döner.
- `owed(address)`, `nextListingId`.
- `encodeList(price)`: arayüzler için `data` üretir.

**Bilinen ve kabul edilen durum:** Oyun kaydı herkese açık. Bir alıcı kendi oyununu kaydedip kendi id'siyle alım yaparak %2.5'i geri alabilir. Bu bir "yönlendirme ücreti" modeli. Arayüzler kendi id'lerini doldurduğu için pratikte sorun değil. Jüri sorarsa dürüstçe söylenir.

### 7.2 SDK: `sdk/market.ts` (yeni dosya)

`sdk/world.ts` dondurulmuş, ona eklenmez. Yeni dosya şunları sunar:
- `createMarket({ world, marketAddress })`: `world`'ün `publicClient` ve cüzdanını kullanır.
- Okuma: `listings(item?)` (dolu ilanlar, ucuzdan pahalıya), `myListings()`, `owed(addr?)`, `monBalance(addr?)` (mevcut `read.nativeBalance` sarmalanır).
- Yazma: `list(item, amount, priceMon)` (içeride `world.transfer(market, item, amount, encode(price))`), `buy(id, amount, gameId)` (`value` hesaplanır), `cancel(id)`, `withdraw()`.
- Fiyatlar arayüzde MON (ondalıklı) gösterilir, zincirde wei. Dönüşüm `parseEther` / `formatEther` ile yapılır.
- `watchMarket(onLogs)`: `watchEvents` ile aynı yoklama mantığı, market adresi için.
- `npm run abi` market ABI'sini de dışa aktarır.

### 7.3 Deploy: `scripts/deploy.ts`

- BountyBoard'dan sonra `MonMarket` deploy edilir (`world.address` ile).
- Oyun kaydına `"World Market"` → `${appUrl}/market.html` eklenir.
- **Oyun id'leri sabit kodlanmaz** *(builder kontrolünden sonra eklendi, bizim kararımız)*. Kayıt herkese açık olduğu için sıra garanti değil. Deploy betiği her kaydın gerçek id'sini `GameRegistered` olayından okur. `.env.local`'e `VITE_MARKET_ADDRESS`, `VITE_MARKET_GAME_ID` ve `VITE_MINE_GAME_ID` gerçek değerleriyle yazılır. Arayüz id'yi env'den okur.
- **Var olan dünyaya ekleme** *(bizim kararımız)*: Monad testnet'te zaten bir WorldCore var (`deployments/monadTestnet.json`). `MARKET_ONLY=1` ile betik yeni WorldCore ve BountyBoard deploy etmez, oyunları tekrar kaydetmez. Sadece `MonMarket`'i deploy edip `"World Market"`'i kaydeder. `VITE_MINE_GAME_ID` mevcut kayıtta adı "Mine It" olan oyunun id'sinden okunur. Sıfırdan kurmak ya da mevcut dünyayı korumak deploy anında seçilir. Doküman ikisini de destekler. `scripts/register-games.ts` World Market'i de bilir hale getirilir.
- `deployments/<net>.json` dosyasına `monMarket` ve `marketGameId` eklenir.
- `deploy.ts` ve `register-games.ts` hangi cüzdanla çalışıyorsa (`DEPLOYER_PRIVATE_KEY` ya da Hardhat #0) o cüzdan **World Market'in geliştiricisi** olur. Komisyon `owed[deployer]`'da birikir.

### 7.4 Pazar sayfası: `app/market.html` + `app/src/market.ts`

```
┌ ONE WORLD · MARKET ─────────────────── 0x12…ab · 0.48 MON ┐
│ [Demir] [Odun] [Kılıç] [Kazma]                            │
│                                                           │
│ İLANLAR (ucuzdan pahalıya)                                │
│  ⛓ 20 demir   0.002 MON/adet   0x9f…  [adet: 5 ] [Al]     │
│  ⛓ 10 demir   0.003 MON/adet   0x3c…  [adet: 10] [Al]     │
│                                                           │
│ SAT                     │ İLANLARIM                       │
│  Eşya [Demir ▾]          │  #4 ⛓ 15 kaldı  0.002  [İptal] │
│  Adet [  ] Fiyat [ ] MON │                                 │
│  [MON ile listele]       │ BEKLEYEN ÖDEMEM                 │
│                          │  0.00 MON [Çek] (varsa)         │
│                                                           │
│ GELİŞTİRİCİ KAZANÇLARI (herkese açık, zincirden)          │
│  World Market   0x7a…  0.0125 MON  (12 satış)             │
│  Mine It        0x7a…  0.0050 MON  (3 satış)              │
│  Lumberjack     0xc1…  0.0000 MON                         │
│ CANLI AKIŞ: 0x9f… 5 demir aldı · 0.01 MON · Mine It       │
└───────────────────────────────────────────────────────────┘
```

- Mevcut `common.ts` kullanılır: `playerWorld()`, `ensureGas()`, `act()`, `toast()`, `mountHud()`.
- Alırken `gameId = VITE_MARKET_GAME_ID` gönderilir.
- "Bekleyen ödemem" kutusu sadece `owed[ben] > 0` ise görünür. Bu durum, MON'u doğrudan gönderilemeyen bir satıcı için oluşur. Burner cüzdanlarda pratikte olmaz.
- **Geliştirici kazançları tablosu** *(kullanıcının kararı: seçenek A)*: Kayıttaki her oyun için geliştirici adresi, `owed[developer]` ve `Bought` olaylarından sayılan satış adedi ile toplam komisyon gösterilir. Herkes görür, cüzdan gerekmez. Çekilmiş tutarlar `Withdrawn` olaylarından eklenir, böylece "toplam kazanılan" düşmez. Aynı geliştiricinin birden çok oyunu varsa `owed` adres başına tek olduğu için satır oyun bazında olay toplamından hesaplanır.
- Bakiye yetmezse sayfa mesaj gösterir. Testnet'te faucet linki, yerelde funder.
- Home sayfasındaki oyun kartları arasına "World Market" kartı eklenir (`app/src/home.ts`, çekirdek dosyası).
- `vite.config.ts` `input` listesine `market` eklenir.

### 7.5 Mine It: satış paneli

- Panelde **Gold / MON** seçimi olur. Varsayılan MON.
- MON seçiliyse fiyat MON cinsinden girilir. `market.list(...)` çağrılır. Komisyon id'si `VITE_MINE_GAME_ID` olur, ama ilanı açan değil alan taraf id'yi gönderir. Mine It'ten açılan ilan pazar sayfasında satılırsa komisyon pazar sayfasına gider. Bu kabul edildi.
- Gold seçiliyse eski `createOffer` akışı aynen çalışır.

### 7.6 Demo için MON

- Yerel: Funder her yeni cüzdana 0.5 MON veriyor. Fiyatlar 0.001–0.01 MON aralığında tutulursa yeter. Gerekirse `FUNDER_DRIP_MON` artırılır.
- Testnet: Alıcı cüzdana resmi faucet'ten MON konur. Funder sadece gas verir, bütçesi sınırlı.
- Demo akışı: (1) Madenci Mine It'te demir toplar, MON ile listeler. (2) İkinci tarayıcı pazar sayfasından alır. (3) Madencinin MON bakiyesi artar. (4) Pazar sayfasındaki geliştirici kazançları tablosunda World Market satırı artar. (5) İstenirse terminalden `npm run withdraw -- --local` (ya da testnet) ile geliştirici parasını çeker. Bakiye değişimi ekranda görünür.
- Yeni betik `scripts/withdraw.ts`: deploy cüzdanıyla `withdraw()` çağırır, önce ve sonra bakiyeyi yazdırır. `package.json`'a `withdraw` script'i eklenir.

### 7.7 Testler: `test/MonMarket.test.ts`

- Listeleme: doğru kayıt ve olay. Gold reddedilir. Eşya 5 ve üstü reddedilir. `amount = 0` veya `price = 0` reddedilir. Yanlış `data` uzunluğu reddedilir.
- `onERC1155Received`'i world dışından doğrudan çağırmak `NotWorld` ile reddedilir.
- Kısmi alım: eşya ve para doğru yere gider. `remaining` azalır.
- Komisyon: geçerli `gameId` ile %2.5 geliştiriciye birikir, geçersiz id ile komisyon sıfır.
- `msg.value` eksik veya fazlaysa `WrongPayment`.
- Satıcı MON kabul etmeyen bir kontrat olsa da alım başarılı olur ve tutar `owed`'a yazılır.
- İptal: sadece satıcı yapabilir, kalan eşya geri döner. İptal edilmiş ilan alınamaz.
- `withdraw`: tutar gönderilir ve sıfırlanır. İkinci çağrıda gönderilecek bir şey kalmaz.
- Reentrancy: kötü niyetli bir satıcı kontratı `receive` içinden `buy` veya `withdraw` çağırırsa engellenir.
- Mevcut 37 test geçmeye devam eder.

## 8. Builder'a bırakılanlar

- Pazar sayfasının görsel stili. Mevcut `style.css` ile uyumlu olmalı.
- Olay yoklama aralığı, liste sayfalama boyutu.
- Hata mesajlarının tam metni. Kısa ve İngilizce olmalı, mevcut arayüz İngilizce.
- `INTEGRATION.md` içine "MON pazarı ve komisyon nasıl kazanılır" bölümü. Kısa tutulur.
