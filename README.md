# Kaniş

Kaniş, Erciyes Tekir kayak paketi için ortak alım havuzu ve ters açık artırma prototipi. Alıcı tavan tutarı zincirde kilitler. Esnaf ajanları teminat karşılığında daha düşük fiyatlar teklif eder. Alıcı fiyat farkını çekebilir. Kazanan esnaf siparişi teslim ederken alıcının imzaladığı QR kuponuyla tahsilat yapar.

[Canlı tarayıcı provası](https://kanis-one.vercel.app) · [90 saniyelik tanıtım filmi](videos/kanis-tanitim.mp4)

## Yerel zincir provası

Anvil üzerinde 50 ayrı alıcıyla katılım, ters açık artırma, fiyat farkı iadesi ve imzalı kupon tahsilatı doğrulandı. Kazanan fiyat esnaf işlemlerinin zincire alınma sırasına bağlıdır.

## Çalıştır

**Tarayıcı provası** için Node.js 22+ yeterli. Prova verileri açıkça etiketlenir ve bir işlem göndermez.

```sh
npm ci
npm run dev
```

[127.0.0.1:3000](http://127.0.0.1:3000) adresinde havuza katıl, 50 alıcıyı başlat ve pazarlığı aç. 20 saniye sonra **Esnaf & POS** ekranından fiyat farkını al, kupon oluştur ve tahsil et.

**Yerel EVM** için [Foundry](https://getfoundry.sh/introduction/installation/) v1.7.1 ile `forge` ve `anvil` kur.

```sh
npm run contract:build
npm run contract:test
npm run demo:local
```

Yerel demo, loopback Anvil’e kontratı kurar. Terminaldeki `operatorUrl` bağlantısını açarak aynı adımları gerçek EVM işlemleriyle çalıştır. Bağlantı bu çalıştırmaya özel operatör anahtarı içerir. RPC ve operatör yalnızca `127.0.0.1` üzerinde çalışır. Araçlar `PATH` veya `.kanis/bin` üzerinden bulunur. Komut satırından uçtan uca kontrol için `npm run demo:local -- --prove` kullanılabilir.

## Monad Testnet

Hedef ağ Monad Testnet (`10143`). Arayüz için `.env.example` içindeki adres, fırsat numarası, başlangıç bloğu ve bilinen esnaf adreslerini doldur. `NEXT_PUBLIC_KANIS_MODE=testnet` derlemesinde panelden provayla testnet arasında geçilebilir. Alıcı cüzdanı tarayıcı sekmesinde oluşturulur. Test MON’u [resmî faucet](https://faucet.monad.xyz/) üzerinden al. Sekmeyi kapatınca tarayıcı cüzdanına erişim kaybolabilir. Bu akış yalnızca test MON içindir.

Daha önce fonlanmış, projeye özel bir testnet anahtarını Git tarafından yok sayılan `.kanis/monad.key` dosyasına koy veya `KANIS_DEPLOYER_KEY_FILE` ile başka bir dosya belirt. Dağıtım ve otomatik prova:

```sh
npm run contract:build
npm run abi
npm run deploy:chain
npm run prove
```

`parallel-join` kendine ait nonce sırası olan 50 ayrı EOA ile katılım gönderir. `merchant-agents` üç ayrı cüzdandan, her satıcının fiyat tabanını ve adımını gözeterek teklif verir. Testnet POS’ta kazanan esnafın bağlı cüzdanı işlemi imzalar. Tarayıcı cüzdanı işlemlerini yerel olarak imzalayan bir test EOA’sıdır. Üretimde kullanıcı kontrollü gömülü cüzdan veya kısıtlı delegasyon, ayrıca fon güvenliği incelemesi gerekir. [Monad Testnet ağ bilgisi](https://docs.monad.xyz/developer-essentials/testnet)

## Escrow ve telemetri

```mermaid
flowchart LR
    B[Alıcılar] -->|Tavan fiyat depozitosu| O[Açık havuz]
    O -->|Alıcı eşiği| A[Ters açık artırma]
    E[Esnaf ajanları] -->|Düşük fiyat ve teminat| A
    A -->|Kazanan teklif| S[Sonuç]
    A -->|Teklif yok| R[Depozito iadesi]
    S -->|Alıcı fiyat farkını çeker| B
    S -->|İmzalı tek kullanımlık QR| P[Esnaf tahsilatı]
    S -->|Teslim süresi geçerse| D[Depozito kalanı ve teminat payı]
```

- **Katılım.** `joinDeal` bir alıcı pozisyonuna ve 16 sayaçtan birine yazar. Aynı shard’ı seçen cüzdanlar aynı sayaç slotunu paylaşır. Bu tasarım global sayaç üzerindeki yığılmayı azaltır. Eşzamanlı gönderim ve aynı blokta dahil edilme, yürütme motorunda çakışmasız çalışma kanıtı sayılmaz.
- **Teminat.** Kazanan grup fiyatının alıcı başına %15’i escrow’da durur. Geçilen satıcı teminatını çeker. Süresinde kullanılmayan kupon, ödenmiş fiyat farkı düşüldükten sonra depozitonun kalanını ve alıcının teminat payını açar. Kazananın teslim ettiği kuponlara düşen pay, diğer alıcıların talep zamanından bağımsız çekilebilir.
- **Kupon.** EIP-712 domain’i ağ ve kontrat adresine bağlanır. İmza fırsatı, alıcıyı ve nonce’u kapsar. Zincir, kazanan esnafı ve alıcının harcanmamış pozisyonunu denetler. [OpenZeppelin EIP-712](https://docs.openzeppelin.com/contracts/5.x/api/utils/cryptography#EIP712)
- **Ölçüm.** RPC makbuz gecikmesi istemcinin ölçtüğü süredir. Konsensüs finality’si ayrı bir metriktir. Monad maliyeti hesaplanırken gönderilen gas limiti ve makbuzdaki efektif gas fiyatı kullanılır. Varsayılan prova ölçeği `0,01 MON = 1.000 TL`. Testnet dağıtımında ölçek ortam değişkeniyle ayarlanabilir. [MonadBFT](https://docs.monad.xyz/monad-arch/consensus/monad-bft), [Monad gas fiyatlandırması](https://docs.monad.xyz/developer-essentials/gas-pricing)

## Doğrulama

```sh
npm run contract:test
npm run typecheck
npm run build
npm audit --audit-level=moderate
```
