# KANIS — Monad Blitz Master Planı

> [!IMPORTANT]
> **Tek Cümlelik Konumlandırma:** 4.000 yıl önce Anadolu'nun ilk yazılı ticaret kontratları Kayseri Kültepe-Kaniş'da kil tabletlere yazıldı. **Kaniş**, toplu alım gücünü ve canlı Kayseri pazarlığını Monad'ın 300 ms blokları ve slot-bazlı paralel yürütme motoruyla zincire taşıyarak %25 pazaryeri komisyonunu ve 30 gün ödeme vadesini ortadan kaldırır.

---

## 1. Ürün Özeti & Temel Değer Önerisi

### Çözdüğü Reel Problem
1. **Tüketici tarafı (Enflasyon & Alım Gücü):** Tekil alıcı yüksek perakende fiyat öder; Web2 "grup alım" denemeleri iptal/hayalet sipariş yüzünden satıcıyı ikna edemez.
2. **Esnaf tarafı (%20–35 Komisyon + T+30 Vade):** Pazaryerleri yüksek komisyon keser ve parayı haftalarca içeride tutar.
3. **Güven tarafı (Şeffaflık):** Merkezi ters açık artırmalarda platform sahte teklif basabilir veya kendi seçtiği satıcıyı kayırabilir.

### Kaniş'un Çözümü (3 Aşamalı Akış)
1. **Paralel Talep Havuzu (`OPEN`):** Alıcılar (ör. *Erciyes Tekir Günlük Kayak + Ekipman Paketi — Tavan 1.000 TL*) parayı non-custodial akıllı kontrata kilitler. Satıcı artık sahte talep değil, **kriptografik olarak kilitli garantili ciro** görür.
2. **20–30 Saniyelik Canlı Ters Açık Artırma (`AUCTION`):** Havuz açıldığında esnafların sabah tek seferlik taban fiyatıyla yetkilendirdiği **otonom teklif ajanları (session keys)** Monad'ın 300 ms bloklarında birbirinin fiyatını canlı kırar (*1.000 -> 940 -> 880 -> 790 -> 710 TL*). Satıcı teklif verirken teslimat güvencesi olarak **slashable teminat (bond)** kilitler.
3. **Anlık İade + 600 ms T+0 QR Ödeme (`SETTLED`):** Süre bittiği an indirim farkı (`maxPrice - winningPrice`) alıcılara açılır. Alıcı işletmede QR kuponunu gösterdiğinde esnaf POS ekranından okutur -> **600 ms deterministik finality** ile ödeme anında esnaf cüzdanına geçer. Satıcı ürünü teslim etmezse teminatı kesilip alıcılara tazminat olarak dağıtılır.

---

## 2. Sistem Mimarisi & Monad Teknik Farkları

### Neden Sadece Monad? (Jüriye Net Kanıt Listesi)

| Monad Özelliği | Doğrulanmış Teknik Değer | Kaniş'daki Zorunlu Karşılığı | Ethereum / Yavaş L2'de Ne Olur? |
|---|---|---|---|
| **Blok & Finality** | ~300 ms blok / ~600 ms 2-tur MonadBFT finality | 20–30 sn canlı ters açık artırma = **~70–100 gerçek blok**; kasada POS hızında QR çekimi | Ethereum'da 20 sn = 1–2 blok; canlı fiyat kırma ve kasada QR imkansız |
| **Slot-Bazlı Paralel Execution** | Optimistic OCC, storage slot granülaritesinde | 50+ alıcı aynı anda havuza girerken `positions[dealId][buyer]` + **16 sharded sayaç** sayesinde sıfır hot-slot çakışması | Tek global sayaç veya yavaş sıra kuyruğuyla darboğaz |
| **Cent Altı Gas & `gas_limit` Modeli** | Yüksek throughput, ücret `gas_limit` üzerinden kesilir | 150–1.000 TL günlük sepetlerde katılım + teklif + iade + QR yakımı ekonomik; sıkı gas tahminiyle israf önlenir | 3–15 USD gas ücreti indirimin tamamını yutar |
| **Full EVM + Session UX** | Standart Solidity / Foundry / `viem` | MetaMask pop-up olmadan gömülü session key ile Web2 hızında gerçek on-chain tx | Her adımda cüzdan onayı UX'i kırar |

### Sistem Akış Diyagramı

```mermaid
flowchart LR
    B["Alıcılar (50 Paralel Cüzdan / Session Key)"] -->|"joinDeal() -> 16 Shard Slot"| C["KanisMarket.sol (Monad Testnet)"]
    M["Esnaf Ajanları (3-4 Rakip Satıcı)"] -->|"bidLower() + Teminat (Her ~500 ms)"| C
    C -->|"Event Stream (WSS / Fast Poll)"| UI["Kaniş Web App (Next.js + viem)"]
    B -->|"İmzalı QR Kupon"| POS["Esnaf POS Ekranı"]
    POS -->|"redeemVoucher() -> 600 ms T+0"| C
    C -->|"Anlık Fark İadesi (Rebate)"| B
    C -->|"Anlık Ödeme (0 Komisyon)"| M
```

---

## 3. Akıllı Kontrat Tasarımı (`KanisMarket.sol`)

### Ağ & Geliştirme Parametreleri (Resmi Monad Docs)
- **Hedef Ağ:** Monad Testnet
- **Chain ID:** `10143` | **Sembol:** `MON`
- **RPC:** `https://testnet-rpc.monad.xyz` | **WSS:** `wss://testnet-rpc.monad.xyz` (Yedek: `https://rpc-testnet.monadinfra.com`)
- **Explorer:** `https://testnet.monadscan.com` ve `https://testnet.monadvision.com`
- **Faucet:** `https://faucet.monad.xyz`

> [!TIP]
> **Para Birimi Kararı (6 Saatlik MVP Güvenliği):** MVP'de ERC-20 `approve()` adımını ortadan kaldırıp her aksiyonu tek işlemde tutmak için **native `MON`** kullanın (ör. `0.01 MON = 1.000 TL` demo ölçeği -> 50 paralel cüzdanın tamamı toplamda sadece ~`0.75 MON` ile çalışır!). Arayüz tüm tutarları net TL + MON karşılığıyla gösterir; README'de prodüksiyonda `USDC / TRY stablecoin` kullanılacağı belirtilir.

### Durum Makinesi (State Machine)

```mermaid
stateDiagram-v2
    [*] --> OPEN: createDeal()
    OPEN --> OPEN: joinDeal() [16 Shard Paralel]
    OPEN --> AUCTION: startAuction() [Shard Toplamı Alınır]
    AUCTION --> AUCTION: bidLower() [Teminat + Fiyat Kırma]
    AUCTION --> SETTLED: finalizeAuction() [Kazanan Var]
    AUCTION --> CANCELLED: finalizeAuction() [Teklif Yok]
    SETTLED --> SETTLED: redeemVoucher() / claimRebate()
    SETTLED --> DEFAULTED: claimDefaultRefund() [Teslimat İhlali -> Slash]
```

### Contention-Free Storage Layout (En Kritik Teknik Detay)
Monad paralel yürütmede çakışmayı **storage slot** bazında tespit eder. Eğer `joinDeal()` içinde tek bir `deal.buyerCount++` güncellenirse 50 eşzamanlı işlem sıraya düşer. Bunu önlemek için:

```solidity
uint8 public constant SHARD_COUNT = 16;

struct Deal {
    address creator;
    uint256 maxUnitPrice;      // Ör: 0.01 MON (= 1.000 TL)
    uint256 minBidStep;        // Ör: 0.0002 MON (= 20 TL)
    uint256 auctionDuration;   // Ör: 20 saniye
    uint64  auctionEnd;
    uint64  redeemDeadline;
    uint32  minBuyers;
    uint32  lockedBuyers;      // startAuction()'da 16 shard toplanıp 1 kere yazılır
    address winningMerchant;
    uint256 winningPrice;
    uint256 winningBond;       // %15 slashable satıcı teminatı
    uint32  bidCount;
    Status  status;            // OPEN, AUCTION, SETTLED, CANCELLED
}

struct BuyerPosition {
    uint256 deposited;
    bool    rebateClaimed;
    bool    redeemed;
}

// 1) Her alıcı tamamen izole slot'a yazar:
mapping(uint256 => mapping(address => BuyerPosition)) public positions;

// 2) Sayaç tek hot-slot yerine 16 shard'a dağılır:
mapping(uint256 => mapping(uint8 => uint32)) public shardCounts;

// 3) Outbid olan satıcıların teminatları pull-pattern ile güvenle birikir:
mapping(address => uint256) public pendingWithdrawals;
```

### Temel Fonksiyonlar (~200 Satır Solidity, OpenZeppelin `ECDSA` + `ReentrancyGuard`)
1. `createDeal(maxUnitPrice, minBidStep, minBuyers, auctionDuration)` -> Yeni fırsat açar (`OPEN`).
2. `joinDeal(dealId)` *(payable)* -> `msg.value == deal.maxUnitPrice`, `!positions[dealId][msg.sender].deposited`. Yalnızca `positions[dealId][msg.sender]` ve `shardCounts[dealId][uint8(uint160(msg.sender) % 16)]` slot'larını günceller. **Global sayaç/array dokunuşu yok.**
3. `startAuction(dealId)` -> 16 shard'ı tek döngüde toplar (`lockedBuyers`), `>= minBuyers` kontrolü yapar, `auctionEnd = block.timestamp + auctionDuration` ile `AUCTION` fazını başlatır.
4. `bidLower(dealId, newUnitPrice)` *(payable)* -> `status == AUCTION`, `block.timestamp <= auctionEnd`, `newUnitPrice <= currentBest - minBidStep`, `msg.value >= requiredBond`. Eski liderin teminatını `pendingWithdrawals[oldLeader] += oldBond` yapar (griefing/reentrancy koruması), yeni lideri yazar ve `ReverseBidPlaced` event'i fırlatır.
5. `finalizeAuction(dealId)` -> Süre dolunca (`block.timestamp > auctionEnd`) kazananı kilitler (`SETTLED`) veya teklif yoksa `CANCELLED` yapar.
6. `redeemVoucher(dealId, buyer, nonce, signature)` -> Yalnızca `winningMerchant` çağırır. Alıcının QR içindeki imzasını `ECDSA.recover` ile doğrular, `redeemed = true` işaretler, `winningPrice` tutarını **anında esnafa**, alınmadıysa `maxUnitPrice - winningPrice` farkını **atomik olarak alıcıya** aktarır.
7. `claimRebate(dealId)` -> Alıcı isterse QR okutmadan önce de indirim farkını tek tıkla çekebilir.
8. `claimDefaultRefund(dealId)` -> `redeemDeadline` geçmesine rağmen kullanılmamış/teslim edilmemiş kuponda alıcı `winningPrice` + satıcı teminatından (`winningBond`) oransal slash tazminatını alır.
9. `withdrawPending()` -> Outbid olmuş satıcılar veya teslimatı tamamlamış kazanan satıcı teminatını çeker.

### Monad'a Özgü Güvenlik & Performans Kuralları
- **`gas_limit` disiplini:** Monad gas ücretini `gas_used` değil `gas_limit` üzerinden tahsil eder. `viem` çağrılarında yüksek sabit `gasLimit` yazmak yerine `estimateGas` + %10 tampon kullanın.
- **Sıfır MetaMask pop-up UX:** Tarayıcı `viem` `privateKeyToAccount` ile gömülü session key oluşturur; `/api/faucet` demo cüzdanına tek seferlik fon gönderir (opsiyonel "MetaMask ile Fonla" butonu da bulunabilir).
- **EIP-7702 notu:** Hackathon'da hız ve kararlılık için ephemeral session key kullanılır; prodüksiyonda EIP-7702 delegation + limitli session key mimarisine geçileceği (ve Monad'daki 10 MON reserve balance tabanına dikkat edileceği) teknik dokümanda belirtilir.

---

## 4. UX & Ekran Tasarımı (Video Odaklı Estetik)

> [!NOTE]
> **Görsel Kimlik — "Anadolu Obsidyeni" (Generic Neon Crypto Slop Değil!):**
> - **Arka plan:** `#0B0C10` (Kayseri'nin siyah volkanik bazalt taşı / Erciyes atmosferi)
> - **Kart yüzeyleri:** `#14161D`, ince 1px `#232634` sınırlar
> - **Birincil vurgu (Ticaret / Kültepe Kil Altını):** `#E2A856`
> - **İkincil vurgu (Monad Canlı Blok Telemetrisi):** `#836EF9`
> - **Kazanç / Finality / Fiyat Düşüşü:** `#22C55E`
> - **Tipografi:** Başlık & UI `Plus Jakarta Sans` veya `Space Grotesk`; tüm fiyat, geri sayım, blok no ve ms değerleri **`JetBrains Mono` (`tabular-nums`)** ile (sayılar değişirken kayma olmaz!).

### 3 Odaklı Sekme (Tek Ekranda Temiz Kayıt İçin)

#### Sekme 1: `Canlı Pazarlık` (Ana Sahne)
- **Üst Banner (Canlı Fırsat Kartı):** *"Erciyes Tekir Günlük Kayak + Ekipman Paketi"* — Tavan: `1.000 TL` | Hedef: `20+ Alıcı` | Durum Rozeti (`HAVUZ AÇIK` -> `CANLI PAZARLIK` -> `TAMAMLANDI`).
- **Sol Kolon — Paralel Katılım & 16-Shard Grid:**
  - Büyük tek tık buton: **"Ortak Alıma Katıl (Sıfır Pop-up)"** -> Tıklanınca ~600 ms'de yeşil tik + altta tx toast'ı.
  - Demo tetikleyici: **"50 Alıcı Paralel Stres Başlat"** -> 4×4 (16 shard) kutucuğu gerçek zamanlı yanıp sönerek dolar; her kutunun içinde shard'daki alıcı sayısı ve son blok numarası görünür.
- **Orta Kolon — 20 Saniyelik Fiyat Şelalesi (Hero Görsel):**
  - Dev geri sayım (`20.0s`) + canlı düşen basamaklı fiyat grafiği (`1.000 -> 940 -> 880 -> 790 -> 710 TL`).
  - Altında büyük yeşil kazanç bandı: **"Cebinde Kalan İndirim: +290 TL (%29)"**.
  - 3–4 rakip Kayseri esnaf kartı (*Erciyes Kayak Evi*, *Tekir Outdoor*, *Talas Spor*, *Kültepe Kiralama*) — her teklifte lider kart öne çıkar, teminat kilitli rozeti görünür.
- **Sağ Kolon — Canlı Monad Akışı:**
  - Her on-chain event anlık satır olarak düşer: `Blok #... | 580 ms | Tekir Outdoor -> 790 TL | 0x4f9c... ↗` (tıklanabilir Monadscan linki).

#### Sekme 2: `Esnaf & POS` (Yan Yana Mobil Simülasyon)
- **Sol Panel (Alıcı Telefonu):** Kazanan fiyat, **"290 TL Fark İadesi Alındı"** bildirimi ve kriptografik imzalı **Canlı QR Kupon**.
- **Sağ Panel (Esnaf POS + Ajan Kuralı):**
  - Üstte esnafın tek seferlik kural paneli (*"Taban Fiyat: 700 TL | İndirim Adımı: 20 TL | Otonom Pazarlık: AKTİF"*).
  - Altta **"QR Okut & T+0 Tahsil Et"** butonu -> Tıklandığı an `redeemVoucher()` tetiklenir, 600 ms içinde esnaf bakiyesi `+710 TL` zıplar.
  - Alt kıyas şeridi: `Geleneksel Pazaryeri: -177 TL komisyon, 30 gün vade` vs `Kaniş (Monad): 0 TL komisyon, 0.6 saniye`.

#### Sekme 3: `Monad Telemetri` (Jüri Mühendisleri İçin Kanıt Paneli)
- Canlı RPC metrikleri: Ortalama blok aralığı (ms), ölçülen ortalama finality (ms), toplam paralel tx sayısı, ortalama gas maliyeti (USD/TL).
- Görsel mimari kıyas kartı:
  - **Naive Kontrat (1 Global Sayaç):** 50 eşzamanlı tx -> Storage conflict -> Sıralı re-execution.
  - **Kaniş Kontratı (16 Shard + İzole Pozisyon):** 50 eşzamanlı tx -> Paralel execution.
- Ethereum (2 blok / ~45 USD toplam gas) vs Monad (~65 blok / <0.01 USD toplam gas) canlı simülasyon özeti + doğrulanmış kontrat adresi linki.

---

## 5. Paralel Stres & Esnaf Ajanı Script Mimarisi

Videodaki akışın %100 gerçek ve hatasız olması için repo içinde iki küçük Node/TypeScript (`viem`) script'i bulunur:

1. **`scripts/parallel-join.ts` (50 Gerçek Paralel Cüzdan):**
   - Önceden üretilmiş ve ~`0.015 MON` ile fonlanmış **50 farklı private key** kullanır (tek cüzdanla atılırsa nonce yüzünden sıraya girer; **50 ayrı EOA şart!**).
   - `Promise.all` ile 50 adet `joinDeal(dealId)` işlemini aynı milisaniyede Monad Testnet RPC'sine gönderir.
   - Gerçek `txHash`, düştüğü `blockNumber` ve başlangıç-onay arası `latencyMs` değerlerini ölçer ve UI'a/terminale basar.
2. **`scripts/merchant-agents.ts` (3–4 Otonom Kayseri Esnaf Ajanı):**
   - Her esnafın kendi private key'i, kendi gizli `floorPrice` ve `step` kuralı vardır:
     - *Erciyes Kayak Evi:* taban `760 TL`, adım `30 TL`
     - *Talas Spor:* taban `730 TL`, adım `25 TL`
     - *Tekir Outdoor:* taban `710 TL`, adım `20 TL`
   - `AUCTION` event'ini dinler; lider kendisi değilse ve `currentBest - step >= floorPrice` ise ~400–900 ms arayla gerçek `bidLower()` tx'i gönderir (teminat dahil).

---

## 6. 105 Saniyelik Hibrit Video Planı (Saniye Saniye Storyboard)

> [!WARNING]
> **Altın Kural:** Video **ne %100 AI reklamı ne de sıkıcı düz Loom kaydı** olacak. İlk 20 saniye AI sinematik kanca ile dikkat çekecek, orta 60 saniyede **%100 gerçek çalışan Kaniş arayüzü + gerçek Monad Explorer kanıtı** gösterecek, son 25 saniyede teknik Monad üstünlüğüyle kapatacak.

### Saniye Saniye Akış

| Zaman | Tür | Görsel / Sahne | Türkçe Seslendirme (VO — ~150 kelime/dk, net ve enerjik) | Ekranda Kalan Metin / Efekt |
|---|---|---|---|---|
| **0:00 – 0:10** | **AI Sinematik** | Kayseri Kültepe'de 4.000 yıllık bir kil tabletin yakın çekimi; çivi yazısı çizgileri altın ışıkla parlayıp dijital veri bloklarına dönüşüyor. | *"4.000 yıl önce Anadolu'nun ilk yazılı ticaret kontratları Kayseri Kültepe-Kaniş'da kil tabletlere kazındı."* | `M.Ö. 2000 — KANIS, KAYSERİ` |
| **0:10 – 0:20** | **AI Sinematik -> Match-Cut** | Modern bir yerel esnafın telefonunda %25 komisyon kesintisi ve "30 gün ödeme vadesi" kırmızı uyarısı -> ekran karanlık obsidyen Kaniş arayüzüne kesintisiz geçiş yapar. | *"Bugünse yerel esnaf %25 pazaryeri komisyonu ve 30 gün vade altında eziliyor; tüketici tek başına pahalıya alıyor. Biz Kaniş'u 300 milisaniye bloklarla Monad'a taşıdık."* | `-%25 Komisyon / 30 Gün Vade` -> **`KANIS`** |
| **0:20 – 0:38** | **Gerçek Ekran Kaydı** | **Sekme 1 (`Canlı Pazarlık`):** *"Erciyes Kayak Paketi — 1.000 TL"* kartı. Kullanıcı tek tıkla katılır (**sıfır MetaMask pop-up**, 600 ms yeşil onay). Hemen ardından 50 paralel alıcı tetiklenir; 4×4 **16-Shard Grid** 2 saniyede canlı yanıp dolar. | *"Kaniş'da alıcılar gömülü session key ile sıfır pop-up, tek tıkla kilitli talep havuzuna giriyor. 50 paralel cüzdan, tek bir global sayaç yerine 16 izole storage shard'ına yazdığı için Monad'da çakışmasız paralel işleniyor."* | `50 Paralel Cüzdan` • `16 İzole Shard` • `0 Pop-up` |
| **0:38 – 1:02** | **Gerçek Ekran Kaydı (Zirve!)** | **20 sn Canlı Ters Açık Artırma:** 3 Kayseri esnaf ajanı yarım saniyede bir fiyat kırıyor. Fiyat grafiği şelale gibi `1.000 -> 940 -> 880 -> 790 -> 710 TL` düşüyor; sağda gerçek blok numaraları akıyor; altta *"Cebinde Kalan: +290 TL (%29)"* büyüyor. | *"Havuz kilitlenince esnafların önceden taban fiyatını belirlediği otonom teklif ajanları 20 saniyelik canlı ters açık artırmaya giriyor. Her yarım saniyede bir fiyat kırılıyor — Ethereum'da 2 bloğa sıkışacak bu canlı pazarlık, Monad'da onlarca deterministik blokta gerçek zamanlı akıyor."* | `300 ms Blok` • `1.000 TL -> 710 TL` • `-%29 İndirim` |
| **1:02 – 1:22** | **Gerçek Ekran + Monadscan** | **Sekme 2 (`Esnaf & POS`):** Alıcı telefonunda **290 TL anlık iade + QR kupon**. Esnaf POS'tan QR okutur -> **600 ms'de `+710 TL` T+0 ödeme**. Ardından **3–4 sn net şekilde `testnet.monadscan.com`** açılır; gerçek tx hash'leri ve blok süreleri zoom ile gösterilir. | *"Süre dolduğu an indirim farkı alıcıya iade ediliyor. Esnaf kasada QR'ı okuttuğu an 600 milisaniyede, sıfır komisyonla parasını alıyor. Teslim etmeyen satıcıya karşı kilitli slashable teminat da kontratta. İşte tüm bu işlemler doğrudan Monad Testnet üzerinde."* | `T+0 Ödeme: 600 ms` • `Gerçek On-Chain Kanıt (Monadscan)` |
| **1:22 – 1:45** | **Temiz Motion Grafik / Sekme 3** | **Sekme 3 (`Monad Telemetri`):** Sol: Naive Global Counter (çakışma) vs Kaniş 16-Shard (paralel). Sağ: Ethereum vs Monad maliyet/hız kıyası. Kapanış kartı: **KANIS** logosu, kontrat adresi, GitHub & canlı link. | *"Sharded paralel depolama, gas-limit disiplini ve sub-second finality: Kaniş, Monad'ın hızını sadece teknik bir metrik olmaktan çıkarıp günlük ticarete indiriyor. Kayseri'nin 4.000 yıllık ticaret aklı, artık 300 milisaniyede zincirde."* | `KANIS — Monad Testnet` • `GitHub + Live Demo URL` |

### Hazır AI Video Üretim Prompt'ları (Veo / Runway / Kling)

**Klip 1 (0:00–0:10 — Kültepe Kil Tabletten Monad Bloklarına):**
> `Cinematic macro shot of an ancient 4000-year-old Anatolian cuneiform clay trade tablet from Kultepe Kayseri resting on dark volcanic basalt stone, warm terracotta gold rim lighting, subtle floating dust particles. The carved cuneiform lines slowly ignite with warm amber and subtle violet light, seamlessly morphing into glowing minimalist geometric blockchain blocks flying forward in parallel lanes, ultra sharp 4K, moody luxury fintech documentary aesthetic, no text, smooth slow push-in camera.`

**Klip 2 (0:10–0:17 — Modern Esnaf Komisyon Baskısı):**
> `Moody cinematic editorial shot inside a cozy modern Turkish local coffee and ski-gear shop in winter, snow-capped Mount Erciyes faintly visible through a misty window in the background. A shop owner looks frustrated at a glowing smartphone screen showing red downward commission charts and a ticking calendar. Warm amber indoor lighting contrasted with cold blue winter daylight outside, shallow depth of field, filmic color grading, realistic 4K, no readable gibberish text.`

**Klip 3 (Opsiyonel 0:17–0:20 — Geçiş Efekti):**
> `Abstract minimalist dark obsidian 3D data stream: 16 parallel luminous tracks in warm gold and Monad violet racing forward in perfect synchronization at high speed on a matte black background, clean Apple-keynote style motion graphics, crisp reflections, 60fps, no text.`

### Kayıt & Kurgu Kalite Kuralları
- **Ekran kaydı:** `1920×1080`, `60 fps`, tarayıcı zoom **`%115–125`** (jüri laptopta izlerken fiyatlar, `ms` değerleri ve tx hash'leri rahat okunmalı!).
- **Seslendirme:** ElevenLabs (Türkçe doğal, haber/ürün lansmanı tonu) veya ekibin net mikrofonla kaydı + çok hafif, gerilimli ambient elektronik alt müzik (-22 dB).
- **Kural:** AI kliplerde asla okunabilir yazı üretmeye çalışmayın (bozulur); tüm metin/alt yazıları CapCut / Premiere / Remotion içinde sonradan temiz tipografiyle bindirin.

---

## 7. 6 Saatlik Hackathon Sprint Planı (2–3 Kişilik Ekip)

| Saat | Kişi A (Blockchain / Kontrat + Script) | Kişi B (Frontend / UX + Session Key) | Kişi C *(veya A+B Paralel: Video & Hikâye)* | Çıktı / Kontrol Noktası |
|---|---|---|---|---|
| **0:00 – 1:00** | Foundry kurulumu, `KanisMarket.sol` yazımı + unit testler (sharded join, reverse bid, redeem, slash). | Next.js + Tailwind + `viem` iskeleti, Obsidyen/Altın tasarım sistemi, 3 sekme layout'u. | AI video kliplerinin (Klip 1–3) üretimi ve en temiz 3 çekimin seçilmesi + seslendirme taslağı. | Kontrat testlerden geçiyor; AI intro klipleri hazır! |
| **1:00 – 2:00** | Monad Testnet (`10143`) deploy & verify; 50 demo cüzdan üretimi + fonlama; `parallel-join.ts` & `merchant-agents.ts` yazımı. | Gömülü session key (`viem`) + `/api/faucet` route; **Sekme 1** (16-Shard Grid + Canlı Fiyat Şelalesi grafiği). | Logo (`KANIS`), kapanış kartı, Ethereum vs Monad kıyas grafiği hazırlığı. | Kontrat Monadscan'de canlı; 50 cüzdan fonlu! |
| **2:00 – 3:30** | Kontrat + frontend canlı event entegrasyonu (`WSS` / 300 ms fast poll); tight `gas_limit` ayarı. | **Sekme 2** (Alıcı QR + Esnaf POS `redeemVoucher`) + **Sekme 3** (Monad Telemetri paneli). | Voiceover (seslendirme) kaydı + CapCut/Premiere şablonunun hazırlanması. | **Uçtan uca canlı demo çalışıyor (Code Freeze hedefi: 3:30)!** |
| **3:30 – 4:15** | Gerçek Monad Testnet üzerinde 2 tam prova: 50 paralel join -> 20 sn fiyat şelalesi -> QR redeem -> Explorer kontrolü. | UI mikro-parlatma, animasyon akıcılığı, Vercel canlı deploy. | 1080p 60fps temiz ekran kayıtlarının alınması (tüm 3 sekme + Monadscan zoom). | Sıfır hata ekran kayıtları elimizde! |
| **4:15 – 5:30** | Temiz `README.md` (mimari diyagram, kontrat adresi, benchmark verisi, kurulum). | Canlı Vercel URL son testi (farklı cihazdan sıfır pop-up kontrolü). | Hibrit video montajı (AI intro + zoom'lu ekran kaydı + alt yazı + ses + müzik) ve 1080p export. | **Final 105 sn video hazır!** |
| **5:30 – 6:00** | Repo son push, kontrat verify kontrolü, teslim formunu doldurma. | Video linki + canlı URL + GitHub linki birlikte doğrulama. | Videoyu baştan sona sessiz ve sesli 1 kez son kontrol etme. | **Teslim tamam!** |

> [!CAUTION]
> **Acil Durum Kapsam Daraltma Planı (Saat 3:30'da Gecikme Olursa):**
> - **Kesilebilecekler (Nice-to-Have):** MetaMask ile opsiyonel fonlama butonu, gerçek kamera QR tarayıcı (yerine tek tık "QR'ı POS'a Aktar / Simüle Et" butonu yeterli!), `claimDefaultRefund` arayüz ekranı (kontratta + Foundry testinde kalması yeterli).
> - **ASLA Kesilmeyecekler (Olmazsa Olmaz):** Gerçek Monad Testnet deploy, 50 paralel cüzdanın 16 shard'a doluşu, 20 sn canlı ters açık artırma grafiği, 600 ms QR tahsilatı, gerçek `testnet.monadscan.com` tx kanıtı.

---

## 8. Jüri Savunma & README Kontrol Listesi

Jüri videoyu izleyip GitHub README'ye baktığında şu 5 sorunun cevabını 10 saniyede görmeli:
1. **"Neden off-chain EIP-712 imzalarıyla yapıp tek final tx atmadınız?"** -> Canlı ters açık artırmada anlık teminat kilidi, manipüle edilemez kamusal fiyat keşfi ve yüzlerce alıcının eşzamanlı non-custodial escrow kilidi zincir üstünde şeffaf olmak zorunda; off-chain sunucu sahte teklif veya sansür riski taşır.
2. **"Paralelliği gerçekten nasıl kullandınız?"** -> `joinDeal()` global sayaç yerine `positions[dealId][buyer]` + 16 parçalı `shardCounts[dealId][shard]` kullanır; 50 farklı EOA eşzamanlı tx attığında slot çakışması oluşmaz.
3. **"Satıcı ucuza kazanıp malı vermezse ne olur?"** -> Her teklif satıcının %15 teminatını (`winningBond`) kilitler; teslim edilmezse süre bitiminde alıcı parasını + satıcı teminatından tazminat payını alır.
4. **"Esnaf bütün gün ihale mi bekleyecek?"** -> Hayır; esnaf taban fiyat ve indirim adımını 1 kere belirler, yetkili otonom teklif ajanı 300 ms bloklarda onun yerine yarışır.
5. **"Gerçekten Monad'da çalıştı mı?"** -> README'nin en üstünde doğrulanmış `KanisMarket` kontrat adresi, canlı demo linki ve 50 paralel tx'lik örnek Monadscan işlem hash'leri yer alır.
