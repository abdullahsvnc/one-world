# One World — Ekip kılavuzu (hackathon, 3 kişi)

Bu dosya ekip ve ekibin AI ajanları içindir. Önce bunu, sonra `README.md`, `INTEGRATION.md` ve `PROGRESS.md` dosyalarını okuyun.
`PROGRESS.md` güncel durumun tek kaynağıdır.

## 1. Kurulum (5 dk)

```bash
npm install
npx hardhat node                 # terminal 1: yerel zincir (açık kalsın)
npm run deploy:local             # terminal 2: WorldCore + BountyBoard deploy, app/.env.local yazılır
npm run funder -- --local        # terminal 3: burner cüzdanlara gas dağıtıcı (:8787)
npm run dev                      # terminal 4: oyunlar http://localhost:5173
npm test                         # 37 test geçmeli
npm run lumberjack -- --local    # isteğe bağlı: 4. uygulama (ABI-only bot)
```

- Yerel zincir kapanınca durum silinir. Tekrar `npx hardhat node` ve `npm run deploy:local` çalıştırın.
- Tarayıcı cüzdanı yok. Her sayfa `localStorage` içinde bir burner anahtar üretir (`oneworld.burner`).

## 2. Kim ne yapar

| Kişi | İş | Dokunduğu dosyalar | Branch |
|---|---|---|---|
| Çekirdek (Abdullah + Claude) | Kontrat, SDK, deploy, testnet + Mine It (madencilik) | `contracts/`, `sdk/`, `scripts/`, `test/`, `tools/`, `app/mine.html`, `app/src/mine*.ts` | `main`, `feat/mine-game` |
| Arkadaş 1 | Forge Defense (bitti) + Forge It (demircilik) | `app/td.html`, `app/src/td*.ts`, `app/forge.html`, `app/src/forge*.ts` | `feat/forge-game` |
| Arkadaş 2 | Pitch, demo senaryosu, dashboard görselleri, hileli Mine It kopyası | `app/style.css`, `app/dashboard.*`, yeni `app/mine-cheat.*`, `docs/` | `feat/pitch-dashboard` |

- Herkes kendi branch'inde çalışır ve `main`'e PR açar.
- Yeni sayfa eklerseniz `app/vite.config.ts` içindeki `input` listesine ekleyin.
- Aynı dosyaya iki kişi yazmasın. Gerekirse önce gruba yazın.

## 3. Dondurulmuş arayüz (değiştirmeyin)

- `contracts/IWorldCore.sol`: oyunların bağlandığı arayüz. Değişiklik gerekiyorsa çekirdeğe yazın, kendiniz değiştirmeyin.
- `sdk/world.ts`: `createWorld()` ve şu fonksiyonlar:
  - **Okuma:** `read.inventory`, `read.energy`, `read.regions`, `read.boss`, `read.goldLeftToday`, `read.openOffers`, `read.games`
  - **Yazma:** `gather(region, times)`, `craft`, `createOffer`, `buy`, `cancelOffer`, `attackBoss`, `registerGame`, `transfer`
  - **Olay takibi:** `watchEvents`
- `sdk/rules.ts`: oyun kurallarındaki sayılar. Arayüzde sayı yazmayın, `RULES` kullanın. Bir test bu dosyayı kontratla karşılaştırır.
- `app/src/common.ts`: `playerWorld()`, `readOnlyWorld()`, `ensureGas()`, `act()`, `mountHud()`, `toast()`.

## 4. Battle mini oyunu (Arkadaş 1)

- **Kural:** Oyunun tamamı tarayıcıda çalışır: hareket, dalgalar, kuleler, çarpışma. Zincire sadece iki şey gider:
  1. **Başlangıç:** oyuncu kaç kılıçla girdiğini seçer. `attackBoss(n)` bu kılıçları yakar ve hasarı ile ödülü zincir hesaplar.
  2. **Kılıç alma:** `read.openOffers(Item.SWORD)` ile teklifleri listeleyip `buy(offerId, n)` ile satın alırsınız.
- **Önemli:** Oyun içi skor zinciri etkilemez. Hasar = kılıç sayısı × 25, kontrat bunu sabit hesaplar. Oyun sadece görsel bir sunum.
- Forge Defense (`app/td.html`, `app/src/td*.ts`) The Great Forge'un yerini aldı. `battle.html` artık `td.html`'e yönlendirir (zincirdeki kayıt id 2 oraya bakıyor).

## 5. Pitch ve hileli kopya (Arkadaş 2)

- `app/mine-cheat.html` sayfası `mine.html` ile aynı çağrıları yapar, ama ekranda "+30 demir" yazar.
- HUD'daki gerçek bakiye zincirden okunur ve +3 gösterir. Demo cümlesi: "A game can lie, it cannot make the world lie."
- Jüriye gösterilecek saldırılar `test/Cheats.test.ts` içinde. `npm test` çıktısı demo için kullanılabilir.
- Dashboard verisi tamamen zincirden okunur. Görsel değişiklik serbest, veri mantığına dokunmadan.

## 6. Kurallar

- **Özel anahtar commit etmeyin.** `.env` git dışında. Sadece testnet anahtarı kullanın.
- Arayüzlerde asla `setApprovalForAll` istemeyin. Başka kontratlara eşya göndermek için push kullanın (`transfer(to, item, amount, data)`).
- Yabancıların yazdığı metni (oyun adı, URL) HTML olarak basmayın, escape edin.
- PR'dan önce: `npm test`, `npx tsc --noEmit -p app/tsconfig.json`, `npm run build`.

## 7. Buluşma noktaları

| Zaman | Ne |
|---|---|
| Şimdi | Arayüz ve ABI donmuş. Yerelde çalışmaya başlayın. |
| ✅ yapıldı | Monad testnet deploy (v2.1, `gatherBatch` ile). WorldCore `0x291485b3920a935487622d49c8d008b078b504e4`, BountyBoard `0xa70e23d208a37c9df06b5899439240971881e4a4` (iki explorer'da doğrulandı). Testnet'e bağlanmak için `app/.env.local` dosyasını silin; `app/.env.production` değerlerini `.env.local`'e kopyalayın. |
| ✅ yapıldı | Canlı site: https://one-world-ten.vercel.app/ (main'e her push otomatik deploy edilir). 3 oyun kayıtlı. Telefondan açınca cüzdan ve gas otomatik gelir. |
| ~2:45 | Demo provası: dashboard + 3 oyun + bot + hileli kopya. |

## 8. Henüz kesin olmayanlar (AI'lar bunlara bağlı kalmasın)

- Ekonomi sayıları (`sdk/rules.ts`) script'li oyuncu simülasyonundan geliyor, insanlarla denenmedi. Deploy öncesi değişebilir.
- Monad testnet `eth_getLogs` blok aralığı limiti belgelenmemiş. SDK 100 bloklu parçalar kullanıyor.
- Herkese açık RPC limiti 20 istek/sn. IP başına mı bilinmiyor. Kalabalık demoda yedek RPC gerekebilir.
- Gas: Monad gas limitini ücretlendirir. SDK tahmini tam limit olarak kullanır (testnet'te tahmin == kullanılan). Ücret işlem başınadır: tıklamaları birleştirin (`world.gather(region, n)` tek işlem, Mine It örneği `app/src/mine.ts`).
- Sybil (çok cüzdanlı bot) riski zincirde sadece sınırlanıyor, çözülmüyor.
