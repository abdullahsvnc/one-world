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
npm test                         # 32 test geçmeli
npm run lumberjack -- --local    # isteğe bağlı: 4. uygulama (ABI-only bot)
```

- Yerel zincir kapanınca durum silinir. Tekrar `npx hardhat node` ve `npm run deploy:local` çalıştırın.
- Tarayıcı cüzdanı yok. Her sayfa `localStorage` içinde bir burner anahtar üretir (`oneworld.burner`).

## 2. Kim ne yapar

| Kişi | İş | Dokunduğu dosyalar | Branch |
|---|---|---|---|
| Çekirdek (Abdullah + Claude) | Kontrat, SDK, deploy, testnet | `contracts/`, `sdk/`, `scripts/`, `test/`, `tools/` | `main` |
| Arkadaş 1 | Battle mini oyunu (tower defense benzeri) | yeni `app/td.html`, `app/src/td.ts` | `feat/battle-game` |
| Arkadaş 2 | Pitch, demo senaryosu, dashboard görselleri, hileli Mine It kopyası | `app/style.css`, `app/dashboard.*`, yeni `app/mine-cheat.*`, `docs/` | `feat/pitch-dashboard` |

- Herkes kendi branch'inde çalışır ve `main`'e PR açar.
- Yeni sayfa eklerseniz `app/vite.config.ts` içindeki `input` listesine ekleyin.
- Aynı dosyaya iki kişi yazmasın. Gerekirse önce gruba yazın.

## 3. Dondurulmuş arayüz (değiştirmeyin)

- `contracts/IWorldCore.sol`: oyunların bağlandığı arayüz. Değişiklik gerekiyorsa çekirdeğe yazın, kendiniz değiştirmeyin.
- `sdk/world.ts`: `createWorld()` ve şu fonksiyonlar:
  - **Okuma:** `read.inventory`, `read.energy`, `read.regions`, `read.boss`, `read.goldLeftToday`, `read.openOffers`, `read.games`
  - **Yazma:** `gather`, `craft`, `createOffer`, `buy`, `cancelOffer`, `attackBoss`, `registerGame`, `transfer`
  - **Olay takibi:** `watchEvents`
- `sdk/rules.ts`: oyun kurallarındaki sayılar. Arayüzde sayı yazmayın, `RULES` kullanın. Bir test bu dosyayı kontratla karşılaştırır.
- `app/src/common.ts`: `playerWorld()`, `readOnlyWorld()`, `ensureGas()`, `act()`, `mountHud()`, `toast()`.

## 4. Battle mini oyunu (Arkadaş 1)

- **Kural:** Oyunun tamamı tarayıcıda çalışır: hareket, dalgalar, kuleler, çarpışma. Zincire sadece iki şey gider:
  1. **Başlangıç:** oyuncu kaç kılıçla girdiğini seçer. `attackBoss(n)` bu kılıçları yakar ve hasarı ile ödülü zincir hesaplar.
  2. **Kılıç alma:** `read.openOffers(Item.SWORD)` ile teklifleri listeleyip `buy(offerId, n)` ile satın alırsınız.
- **Önemli:** Oyun içi skor zinciri etkilemez. Hasar = kılıç sayısı × 25, kontrat bunu sabit hesaplar. Oyun sadece görsel bir sunum.
- **Örnek kod:** `app/src/battle.ts`. Yeni oyun hazır olana kadar eski `battle.html` kalsın.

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
| ✅ yapıldı | Monad testnet deploy. WorldCore `0x2c3b2183e971d7e6d7817019cdcb28a9ec2a7a14`, BountyBoard `0xeab8e0496b34f0d44b2276a754e4ae7d6c1ea12b` (iki explorer'da doğrulandı). Testnet'e bağlanmak için `app/.env.local` dosyasını silin; `app/.env.production` değerlerini `.env.local`'e kopyalayın. |
| ~2:45 | Demo provası: dashboard + 3 oyun + bot + hileli kopya. |

## 8. Henüz kesin olmayanlar (AI'lar bunlara bağlı kalmasın)

- Ekonomi sayıları (`sdk/rules.ts`) script'li oyuncu simülasyonundan geliyor, insanlarla denenmedi. Deploy öncesi değişebilir.
- Monad testnet `eth_getLogs` blok aralığı limiti belgelenmemiş. SDK 100 bloklu parçalar kullanıyor.
- Herkese açık RPC limiti 20 istek/sn. IP başına mı bilinmiyor. Kalabalık demoda yedek RPC gerekebilir.
- Fonksiyon başına gas limiti henüz ayarlı değil (Monad, kullanılan gas'ı değil gas limitini ücretlendiriyor).
- Sybil (çok cüzdanlı bot) riski zincirde sadece sınırlanıyor, çözülmüyor.
