# Jüri soruları ve cevapları (pitch)

Bu dosya pitch için hazır cevapları tutar. Yeni soru eklerken aynı biçimi kullanın: soru, onaylı cevap, destek noktaları, dürüst zayıf nokta.

## "Her tıklamaya ücret ödemek gerçekçi değil mi?"

**Onaylı cevap (kullanıcı onayladı, kelimesi kelimesine):**

> Demoda her şey zincirde, çünkü göstermek istiyoruz. Gerçek üründe oyun zincir dışında kalır, sadece sahiplik değişimleri (satış, başka oyuna taşıma, nadir üretim) zincire gider ve ücreti ticaret komisyonu karşılar. Oyuncu hiç ücret görmez.

**Destek noktaları:**

- **Zincir, veritabanından hiçbir zaman ucuz değildir.** Zinciri, sunucunun veremediği şeyler için seçeriz:
  - Hiçbir şirketin kapatamayacağı ortak bir eşya kaydı.
  - Başka oyunların izin almadan bağlanabilmesi.
  - Herkesin görebildiği ve kimsenin değiştiremediği sabit kurallar.
- **Oyuncu tıklama başına asla ödememeli.** Ücretsiz oyunlar varken bu modelle rekabet edilemez. Birçok web3 oyunu bu yüzden başarısız oldu.
- **Toplu işlem (batching) güvenliği korur.** Zincire "100 demir ver" gitmez; "bölge 0'da 20 kez topla" gider.
  - Kontrat her kuralı yine kendisi uygular: enerji, bölge rezervi, kazma.
  - Zincirin doğrulayamayacağı sonuçları toplamayız. Yoksa "Bir oyun yalan söyleyebilir, dünyaya yalan söyletemez" iddiası bozulur.
  - Ölçülen (Monad testnet, v2.1): 5 tıklama tek işlemde 75k gas. Önceden 5 ayrı işlemde ~400k gas'tı.
- **Gas sponsorluğu:** Ücreti oyun öder, tıpkı bir sunucu faturası gibi. Demodaki funder bunun görünür hali.
- **Gerçek üründe zincir işlemi az olur:** Oyuncu başına günde ~100 işlem yerine ~3–5 işlem (sadece sahiplik değişimleri).

**Ölçek hesabı (kaba, sadece bağlam için):**

- Her tıklama zincirde olsaydı: 10.000 oyuncu × günde 100 tıklama × ~0.01 MON ≈ günde ~10.000 MON.
- MON fiyatı belli değil. Bu yüzden dolar rakamı vermiyoruz.
- Toplu işlemden sonra demoda tıklama başına maliyet ~0.0015 MON. İşlem başına maliyet 0.0075–0.018 MON (102 gwei ile).

**Dürüst zayıf nokta (sorulursa saklamayın):**

- Oyuncuların oyunlar arası ortak sahiplik isteyip istemediğini henüz kanıtlamadık.
