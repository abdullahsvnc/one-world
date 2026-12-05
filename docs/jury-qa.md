# Jüri soruları ve cevapları (pitch)

Bu dosya pitch için hazır cevapları tutar. Yeni soru eklerken aynı biçimi kullanın: soru, onaylı cevap, destek noktaları, dürüst zayıf nokta.

## "Her tıklamaya ücret ödemek gerçekçi değil mi?"

**Onaylı cevap (kullanıcı onayladı, kelimesi kelimesine):**

> Demoda her tıklama zincirde. Gerçek üründe oyunun hareket ve dövüş kısmı zincir dışında kalır. Ortak ekonomiye yeni değer katan her şey (kaynak üretimi) toplu olarak zincirde, kurallarla doğrulanır. Sahiplik değişimleri de zincirde olur. Oyuncu ücret görmez, ücreti oyun veya ticaret komisyonu karşılar.

**Kullanmayın:** "Oyun zincir dışında kalır, sadece sahiplik değişimleri zincire gider."
Bu cümle yanlış. Toplama zincir dışında olursa, eşyanın nereden geldiği konusunda zincir oyuna güvenmek zorunda kalır. O zaman "Bir oyun yalan söyleyebilir, dünyaya yalan söyletemez" iddiası bozulur.

**Hangi iş nerede çalışır:**

| İş | Nerede | Neden |
|---|---|---|
| Yeni değer üretmek: toplama, ganimet, ödül | Zincirde, kontrat kurallarıyla | Zincir kaynağı kendisi doğrulamalı |
| Var olan değeri taşımak: satış, transfer, sahip olunan girdiyle üretim, boss'ta kılıç yakmak | Zincirde | Zincir sahipliği kendisi kontrol eder, güvenli |
| Ortak ekonomiye değer katmayan şeyler: hareket, animasyon, dövüş görselleri, oyun içi skor | Zincir dışında | Kimsenin bakiyesini değiştirmez |

**Destek noktaları:**

- **Toplu işlem (batching) maliyeti düşürür, güvenliği korur.**
  - Zincire sonuç değil eylem gider: "bölge 0'da 20 kez topla" gider, "100 demir ver" gitmez.
  - Kontrat her kuralı yine kendisi uygular: enerji, bölge rezervi, kazma.
  - Ölçülen (Monad testnet, v2.1): 5 tıklama tek işlemde 75k gas. Önceden 5 ayrı işlemde ~400k gas'tı.
- **Zincir, veritabanından hiçbir zaman ucuz değildir.** Zinciri, sunucunun veremediği şeyler için seçeriz:
  - Hiçbir şirketin kapatamayacağı ortak bir eşya kaydı.
  - Başka oyunların izin almadan bağlanabilmesi.
  - Herkesin görebildiği ve kimsenin değiştiremediği sabit kurallar.
- **Oyuncu tıklama başına asla ödememeli.** Ücretsiz oyunlar varken bu modelle rekabet edilemez. Birçok web3 oyunu bu yüzden başarısız oldu.
- **Gas sponsorluğu:** Ücreti oyun öder, tıpkı bir sunucu faturası gibi. Demodaki funder bunun görünür hali.
- **Dürüst olun:** Maliyet düşer ama sıfır olmaz. Maliyeti güvenlik karşılığında ödüyoruz.

**Ölçek hesabı (kaba, sadece bağlam için):**

- Toplu işlem olmadan, her tıklama zincirde: 10.000 oyuncu × günde 100 tıklama × ~0.01 MON ≈ günde ~10.000 MON.
- Toplu işlemle demoda tıklama başına maliyet ~0.0015 MON. İşlem başına maliyet 0.0075–0.018 MON (102 gwei ile).
- MON fiyatı belli değil. Bu yüzden dolar rakamı vermiyoruz.

**Sadece sorulursa anlatın (uzun vadeli seçenekler):**

- **Oyuna özel eşyalar:** Her oyun kendi etiketli eşyasını basar. Diğer oyunlar o eşyayı kabul edip etmeyeceğine kendisi karar verir.
- **Oyun başına üretim tavanı:** Zayıf bir çözüm. Sahte oyun kaydı ucuz olduğu için tavan kolayca aşılır.
- **ZK ile adil oyun kanıtı:** Oyun, sonucu kurallara uygun ürettiğini kanıtlar.

**Dürüst zayıf nokta (sorulursa saklamayın):**

- Oyuncuların oyunlar arası ortak sahiplik isteyip istemediğini henüz kanıtlamadık.

## "Bu da yine oyuna güvenmek değil mi?"

**Cevap:** Dünya oyunlara güvenmiyor, kurallarına güveniyor. Zincire sonuç değil eylem gider; sonucu kontrat hesaplar.

**Güvenin kaldığı üç yer (dürüst olun):**

| Nerede | Durum |
|---|---|
| Botlar ve çok cüzdan (sybil) | Çözülmedi, sınırlı. Kurallar cüzdan başına işler. Ortak bölge rezervleri ve günlük altın tavanları zararı sınırlar. |
| Oyun içi başarıya bağlı ödül | Dünyada yasak. Boss hasarı = yakılan kılıç × 25. Beceri ödülü isteyen oyun, oyuncuların kendi yatırdığı bir ödül havuzundan öder; o oyuna sadece o oyunun oyuncuları güvenir. |
| Oyuncunun kendi oyununa güveni | Kötü bir oyun dünyaya yalan söyletemez. Ama kendi oyuncusuna zararlı bir işlem imzalatabilir. Bu her dApp'te aynıdır (phishing). |

## "Sadece sizin 3 oyununuz mu bağlanabiliyor?"

**Cevap:** Hayır. Herkes izinsiz bağlanır. Tek kural: ham değeri sadece dünya üretir; oyunlar değeri taşır ve dönüştürür.

- Yeni tür oyun mevcut eylemleri kullanır (toplama, üretim, pazar, boss).
- Kendi eşyasını (iksir, kart, kostüm) dünya eşyası karşılığında kendi kontratında basar.
- Turnuva ve PvP ödülünü oyuncuların yatırdığı havuzdan öder.
- Dürüst sınır: yeni bir ham kaynak (ör. taş) için yeni bir dünya sürümü gerekir, çünkü kurallar sabit.
