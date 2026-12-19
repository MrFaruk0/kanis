"use client";

import { useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChartLine, Check, CopySimple, QrCode, Stack } from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useMarket } from "@/lib/use-market";
import { defaultWeiPerTl, weiPerTl } from "@/lib/chain";

type Market = ReturnType<typeof useMarket>;
const tabs = [
  { id: "auction", label: "Canlı Pazarlık", icon: ChartLine },
  { id: "pos", label: "Esnaf & POS", icon: QrCode },
  { id: "telemetry", label: "Monad Telemetri", icon: Stack },
] as const;
const phases = {
  loading: "Bağlanıyor", open: "Havuz açık", auction: "Canlı pazarlık",
  settled: "Tamamlandı", cancelled: "İptal edildi", defaulted: "Teslim süresi doldu",
};
const number = (value: number, decimals = 0) => value.toLocaleString("tr-TR", { maximumFractionDigits: decimals });
const tl = (value: number) => `${number(value)} TL`;
const mon = (value: number, mode: Market["mode"]) =>
  `${number(value * Number(mode === "preview" ? defaultWeiPerTl : weiPerTl) / 1e18, 8)} MON`;
const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const saving = (market: Market) => Math.max(0, market.ceiling - market.price);

export default function Home() {
  const market = useMarket();
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("auction");
  const [copied, setCopied] = useState(false);
  const source = market.mode === "preview" ? "Tarayıcı provası" : market.mode === "local" ? "Yerel EVM" : "Monad Testnet";
  const canJoin = market.phase === "open" && !market.joinClosed && !market.joined && !market.pending
    && (market.mode !== "local" || market.canOperate);
  const contractLink = market.contractAddress && market.explorer
    ? `${market.explorer}/address/${market.contractAddress}` : null;

  async function copyWallet() {
    if (!market.address || !navigator.clipboard) return;
    try { await navigator.clipboard.writeText(market.address); setCopied(true); }
    catch { setCopied(false); }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">K</span><span>KANİŞ</span></div>
        <div className="wallet-cluster">
          <span className={`source-badge ${market.mode}`}><span />{source}</span>
          {market.canSwitchMode && <button className="mode-switch" type="button" onClick={market.switchMode} disabled={!!market.pending}>
            {market.mode === "preview" ? "Testnet’e geç" : "Provaya dön"} <ArrowRight />
          </button>}
          {market.mode === "testnet" && market.address && <a className="faucet-link" href="https://faucet.monad.xyz/" target="_blank" rel="noreferrer">Test MON al <ArrowUpRight /></a>}
          {market.address && <button className="wallet-button" title={market.address} aria-label="Alıcı cüzdan adresini kopyala" onClick={() => void copyWallet()}>
            {copied ? <Check /> : <CopySimple />} {copied ? "Kopyalandı" : short(market.address)}
            <b>{market.balance ? `${market.balance} MON` : "—"}</b>
          </button>}
        </div>
      </header>

      <section className="intro" aria-labelledby="hero-title">
        <div className="intro-grid">
          <div>
            <p className="eyebrow">KÜLTEPE’DEN ERCİYES’E</p>
            <h1 id="hero-title">Kayseri pazarlığı,<br /><em>zincirde.</em></h1>
            <p className="lede">Kayak paketini birlikte al. Havuz büyüdükçe yerel esnaf aynı sipariş için fiyat kırar. Kazanan fiyatla kayak yap, aradaki farkı geri al.</p>
            <div className="hero-actions">
              <button className="primary-action" type="button" onClick={() => void market.join()} disabled={!canJoin}>
                {market.joined ? "Havuza katıldın" : "Ortak alıma katıl"} {market.joined ? <Check /> : <ArrowUpRight />}
              </button>
              <button className="quiet-action" type="button" onClick={() => setTab("telemetry")}>Telemetriyi aç <ArrowRight /></button>
            </div>
          </div>
          <div className="mountain-card">
            <div className="mountain-image" role="img" aria-label="Erciyes’in kış manzarasından ilham alan görsel" />
            <div className="mountain-label"><b>ERCİYES</b><span>TEKİR · KAYSERİ</span></div>
          </div>
        </div>
      </section>

      <nav className="tabs" aria-label="Kaniş ekranları">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`tab ${tab === id ? "active" : ""}`} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
            <Icon />{label}
          </button>
        ))}
      </nav>

      {(market.error || market.pending || market.notice) && <p className={`app-feedback ${market.error ? "error" : ""}`} role="status">
        {market.error ?? market.pending ?? market.notice}
      </p>}

      {tab === "auction" && <Auction market={market} canJoin={canJoin} />}
      {tab === "pos" && <Pos market={market} />}
      {tab === "telemetry" && <Telemetry market={market} />}
      <footer>
        <span>Kaniş · {source}</span>
        <span>Fiyat ölçeği · 1.000 TL = {mon(1000, market.mode)}</span>
        {contractLink && <a href={contractLink} target="_blank" rel="noreferrer">Kontrat {short(market.contractAddress!)} <ArrowUpRight /></a>}
      </footer>
    </main>
  );
}

function Auction({ market, canJoin }: { market: Market; canJoin: boolean }) {
  const progress = Math.min(100, Math.round(100 * market.count / market.minBuyers));
  const auctionRunning = market.phase === "auction";
  const open = market.phase === "open";
  const discount = saving(market);
  return (
    <section className="dashboard-grid" aria-label="Fırsat ve açık artırma">
      <div className="left-column">
        <article className="panel pool-panel">
          <div className="panel-head"><div><span className="kicker">TALEP HAVUZU</span><h2>Günlük kayak paketi</h2><p>Tekir · Ekipman dahil</p></div></div>
          <div className="pool-price">
            <span>Tavan fiyat</span><strong>{number(market.ceiling)} <small>TL</small></strong><span>{mon(market.ceiling, market.mode)}</span>
          </div>
          <div className="progress-line" role="progressbar" aria-label="Alıcı hedefine ulaşma" aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
          <div className="pool-meta"><span><b>{market.count}</b> / {market.minBuyers} alıcı</span><span>%{progress}</span></div>
          <button className={`pool-cta ${market.joined ? "complete" : ""}`} type="button" onClick={() => void market.join()} disabled={!canJoin}>
            {market.joined ? "Havuza katıldın" : market.joinClosed && market.phase !== "loading" ? "Katılım kapalı" : "Ortak alıma katıl"}
            {market.joined ? <Check /> : <ArrowUpRight />}
          </button>
          <div className="shards">
            <span className="kicker">16 SHARD DAĞILIMI</span>
            <div className="shard-grid">
              {market.shards.map((count, index) => (
                <div key={index} className={`shard-cell ${count > 0 ? "filled" : ""}`} title={market.shardBlocks[index] ? `Son blok #${market.shardBlocks[index]}` : undefined}>
                  <b>{String(index + 1).padStart(2, "0")}</b><span>{count}</span>
                </div>
              ))}
            </div>
          </div>
        </article>
        {market.canOperate && open && <article className="panel operator-panel">
          <button className="demo-button" type="button" disabled={market.metrics.parallel === 50 || market.joinClosed || !!market.pending} onClick={() => void market.stress()}>
            50 alıcıyla stres testi <ArrowRight />
          </button>
          <button className="primary-action" type="button" disabled={market.count < market.minBuyers || !!market.pending} onClick={() => void market.start()}>
            Pazarlığı başlat <ArrowRight />
          </button>
        </article>}
        {market.mode === "preview" && <button className="control-link reset" type="button" onClick={() => void market.reset()}>Provayı sıfırla</button>}
      </div>

      <article className="panel waterfall-panel">
        <div className="panel-head">
          <div><span className="kicker">TERS AÇIK ARTIRMA</span><h2>Fiyat şelalesi</h2><p>{phases[market.phase]}</p></div>
          <div className={`auction-clock ${auctionRunning ? "live" : ""}`}>
            <span>{auctionRunning ? "KALAN SÜRE" : "İHALE SÜRESİ"}</span>
            <b>{number((auctionRunning ? market.remainingMs : market.durationMs) / 1000, 1)} <small>sn</small></b>
          </div>
        </div>
        <div className="chart-meta"><span>{discount ? "En iyi teklif" : "Tavan"} <strong>{tl(market.price)}</strong></span><span>{mon(market.price, market.mode)}</span></div>
        <PriceChart market={market} />
        <div className="savings-band">
          <ArrowDownRight size={22} /><span>ALICI BAŞINA İNDİRİM</span><strong>{tl(discount)}</strong>
          <b>%{number(100 * discount / market.ceiling)}</b>
        </div>
        <div className="agents">
          <span className="kicker">ESNAF TEKLİFLERİ</span>
          {market.merchants.map((offer, index) => (
            <div key={offer.id} className={`agent ${offer.leading ? "leader" : ""}`}>
              <span className={`agent-mark ${index % 2 === 0 ? "gold" : "violet"}`}>{offer.name.split(" ").map((name) => name[0]).join("").slice(0, 2)}</span>
              <span className="agent-name">{offer.name}<small>{offer.leading ? "Teminat kilitli" : offer.price === null ? "Teklif bekleniyor" : "Önceki teklif"}</small></span>
              <b>{offer.price === null ? "—" : tl(offer.price)}</b>{offer.leading && <em>LİDER</em>}
            </div>
          ))}
        </div>
        {auctionRunning && market.remainingMs === 0 && market.mode !== "preview" &&
          <button className="demo-button" type="button" disabled={!!market.pending} onClick={() => void market.finalize()}>Pazarlığı kapat <ArrowRight /></button>}
        {market.joined && ["cancelled", "defaulted"].includes(market.phase) &&
          <button className="demo-button" type="button" disabled={!!market.pending} onClick={() => void market.claimRefund()}>Depozitoyu iade al <ArrowRight /></button>}
      </article>

      <div className="right-column">
        <article className="panel stream-panel">
          <div className="panel-head">
            <div><span className="kicker">{market.mode === "preview" ? "PROVA AKIŞI" : "ZİNCİR AKIŞI"}</span><h2>İşlem günlüğü</h2></div>
            <span className="live-label"><i />{market.metrics.latestBlock ? `#${number(market.metrics.latestBlock)}` : market.mode === "preview" ? "PROVA" : "RPC"}</span>
          </div>
          <div className="stream-list">
            {!market.events.length && <p className="empty-stream">Katılımlar ve teklifler burada görünecek.</p>}
            {market.events.slice(0, 12).map((event) => {
              const href = market.explorer && event.hash ? `${market.explorer}/tx/${event.hash}` : null;
              return <div className="stream-item" key={event.id}>
                <span className={`stream-dot ${event.kind === "bid" ? "violet" : event.kind === "redeem" ? "green" : ""}`} />
                <div>
                  {href ? <a href={href} target="_blank" rel="noreferrer"><b>{event.title} ↗</b></a> : <b>{event.title}</b>}
                  <small>{event.block !== undefined ? `Blok #${number(event.block)}` : "Prova"}{event.latencyMs !== undefined ? ` · ${event.latencyMs} ms` : ""}</small>
                </div>
                {event.price !== undefined && <strong>{tl(event.price)}</strong>}
              </div>;
            })}
          </div>
        </article>
        <article className="panel why-panel">
          <span className="kicker">TAHSİLAT</span>
          <div className="metric"><strong>0 <small>TL</small></strong><span>platform komisyonu</span></div>
          <div className="metric"><strong>%15</strong><span>satıcı teminatı</span></div>
        </article>
      </div>
    </section>
  );
}

function PriceChart({ market }: { market: Market }) {
  const width = 520;
  const height = 164;
  const floor = Math.min(market.price, Math.floor(market.ceiling * 0.65));
  const scale = Math.max(1, market.ceiling - floor);
  const x = (ms: number) => Math.min(width, ms / market.durationMs * width);
  const y = (price: number) => 12 + (market.ceiling - price) / scale * (height - 24);
  const end = market.phase === "auction" ? x(market.durationMs - market.remainingMs) : width;
  const last = market.points.at(-1) ?? { ms: 0, price: market.ceiling };
  const cursor = Math.max(end, x(last.ms));
  const path = `M 0 ${y(market.ceiling)} ${market.points.slice(1).map((point) => `H ${x(point.ms)} V ${y(point.price)}`).join(" ")} H ${cursor}`;
  return (
    <div className="price-chart">
      <div className="chart-scale" aria-hidden="true"><span>{number(market.ceiling)}</span><span>{number(floor)} TL</span></div>
      <div className="chart-canvas">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`Teklif zaman grafiği. Tavan ${tl(market.ceiling)}, güncel ${tl(market.price)}`}>
          <defs><linearGradient id="bid-fill" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#e2a856" stopOpacity=".24" /><stop offset="1" stopColor="#e2a856" stopOpacity="0" /></linearGradient></defs>
          <path d={`${path} V ${height} H 0 Z`} fill="url(#bid-fill)" />
          <path d={path} fill="none" stroke="var(--gold)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {market.points.length > 1 && <circle cx={Math.min(width - 4, cursor)} cy={y(last.price)} r="4" fill="var(--green)" />}
        </svg>
        <div className="chart-time" aria-hidden="true"><span>0 sn</span><span>{number(market.durationMs / 2000)} sn</span><span>{number(market.durationMs / 1000)} sn</span></div>
      </div>
    </div>
  );
}

function Pos({ market }: { market: Market }) {
  const [payload, setPayload] = useState("");
  const [copied, setCopied] = useState(false);
  const winner = market.merchants.find((merchant) => merchant.leading);
  const settled = market.phase === "settled";
  const usable = settled && market.joined && !market.redeemed && !market.pending;
  const amount = winner || settled ? tl(market.price) : "—";
  const qr = market.redeemed ? null : market.voucher;
  const tender = payload.trim() || qr || "";

  async function copyVoucher() {
    if (!qr || !navigator.clipboard) return;
    try { await navigator.clipboard.writeText(qr); setCopied(true); }
    catch { setCopied(false); }
  }

  return (
    <section className="pos-layout" aria-label="Kupon ve POS">
      <article className="phone-frame">
        <div className="phone-notch" />
        <div className="phone-top"><span>ALICI CÜZDANI</span><span>{market.mode === "preview" ? "PROVA" : "KANİŞ"}</span></div>
        <div className="phone-content">
          <span className="kicker">ERCİYES TEKİR</span>
          <h2>Kayak kuponu</h2>
          <p>{winner?.name ?? "Kazanan esnaf bekleniyor"}</p>
          <div className="coupon-price">
            <span>{market.redeemed ? "Ödenen tutar" : "Kupon tutarı"}</span>
            <strong>{amount}</strong>
            {settled && <em>{tl(saving(market))} {market.rebateClaimed ? "iade edildi" : "fiyat farkı"}</em>}
          </div>
          <div className="qr-box">
            {qr ? <QRCodeSVG value={qr} size={168} bgColor="#f4f0e8" fgColor="#111318" level="M" marginSize={4} title="Kaniş kayak kuponu" />
              : <div className="qr-empty"><QrCode size={44} /><small>{market.redeemed ? "Kupon kullanıldı" : "Kupon oluşturulmadı"}</small></div>}
            {qr && <small>{market.mode === "preview" ? "Prova kuponu" : "İmzalı kupon"}</small>}
          </div>
          <div className="coupon-actions">
            <button className="control-link" type="button" disabled={!usable || market.rebateClaimed} onClick={() => void market.claimRebate()}>Fiyat farkını al</button>
            <button className="control-link" type="button" disabled={!usable || !!qr} onClick={() => void market.makeVoucher()}>QR kuponu oluştur</button>
            {qr && <button className="control-link" type="button" onClick={() => void copyVoucher()}>{copied ? "Kopyalandı" : "Kupon metnini kopyala"}</button>}
          </div>
        </div>
      </article>

      <div className="pos-side">
        <span className="kicker">ESNAF POS</span>
        <h2>Teslimatı<br /><em>tamamla.</em></h2>
        <p className="lede">Kuponu okuttuktan sonra kazanan esnaf sipariş tutarını tahsil eder.</p>
        {market.canOperate && (
          <div className="rule-card">
            <div className="rule-title">
              <span className="agent-mark gold">TO</span><span><b>Tekir Outdoor</b><small>Teklif ajanı</small></span>
              <button type="button" className={`toggle-on ${market.rules.active ? "" : "off"}`} disabled={market.phase !== "open"} aria-label="Otonom teklif" aria-pressed={market.rules.active}
                onClick={() => market.updateRules({ ...market.rules, active: !market.rules.active })} />
            </div>
            <div className="rule-grid">
              <label>Taban (TL) <input className="rule-input" type="number" min={1} max={999} disabled={market.phase !== "open"}
                value={market.rules.floor} onChange={(event) => market.updateRules({ ...market.rules, floor: Number(event.target.value) })} /></label>
              <label>Adım (TL) <input className="rule-input" type="number" min={20} max={999} disabled={market.phase !== "open"}
                value={market.rules.step} onChange={(event) => market.updateRules({ ...market.rules, step: Number(event.target.value) })} /></label>
            </div>
          </div>
        )}
        <label className="payload-label" htmlFor="voucher-payload">Kupon metni</label>
        <input id="voucher-payload" className="payload-input" value={payload} onChange={(event) => setPayload(event.target.value)}
          placeholder="QR tarayıcıdan çıkan metni yapıştır" autoComplete="off" maxLength={700} />
        <button className={`redeem-button ${market.redeemed ? "redeemed" : ""}`} type="button"
          disabled={!market.canRedeem || !settled || !tender || market.redeemed || !!market.pending} onClick={() => void market.redeem(tender)}>
          {market.redeemed ? "Ödeme tamamlandı" : "QR kuponuyla tahsil et"} {market.redeemed ? <Check /> : <ArrowUpRight />}
        </button>
        <div className="settlement">
          <span>{market.redeemed ? "Esnaf tahsilatı" : market.mode === "testnet" ? "Kazanan esnafın testnet cüzdanı gerekir." : "Tahsilat bekleniyor"}</span>
          {market.redeemed && <strong>+{amount} <small>· {mon(market.price, market.mode)}</small></strong>}
        </div>
      </div>
    </section>
  );
}

function Telemetry({ market }: { market: Market }) {
  const { metrics } = market;
  const cards = [
    { label: "Ortalama blok aralığı", value: metrics.blockMs, unit: "ms", digits: 0 },
    { label: "Ortalama RPC makbuz süresi", value: metrics.receiptMs, unit: "ms", digits: 0 },
    { label: market.mode === "preview" ? "Prova olayları" : "Gözlenen zincir işlemleri", value: metrics.transactions, unit: "", digits: 0 },
    { label: "Ortalama ağ ücreti", value: metrics.averageFeeMon, unit: "MON", digits: 6 },
  ];
  return (
    <section className="telemetry-layout" aria-label="Ağ telemetrisi">
      <div className="telemetry-heading">
        <div><span className="eyebrow">{market.mode === "preview" ? "PROVA" : market.mode === "local" ? "YEREL EVM" : "MONAD TESTNET"}</span><h2>İşlem telemetrisi</h2></div>
        <p>Makbuz süresi, gönderimden RPC’nin işlem sonucunu bildirmesine kadar ölçülür. Konsensüs finality metriği ayrı bir ölçüm gerektirir.</p>
      </div>
      <div className="telemetry-cards">
        {cards.map(({ label, value, unit, digits }, index) => (
          <div className={`tele-card ${index === 0 ? "violet-card" : ""}`} key={label}>
            <span>{label}</span><strong>{value === null ? "—" : number(value, digits)} <small>{value === null ? "" : unit}</small></strong>
            <i>{value === null ? "Örnek bekleniyor" : market.mode === "preview" ? "Simülasyon" : "RPC örneği"}</i>
          </div>
        ))}
      </div>
      <div className="architecture">
        <div className="arch-column">
          <h2>Tek sayaç</h2><div className="arch-visual"><div className="global-slot">buyerCount++</div></div>
          <p>Tüm katılımlar aynı sayaç slotuna yazar. Bu slot eşzamanlı işlemler için ortak çakışma noktasıdır.</p>
        </div>
        <div className="arch-divider" aria-hidden="true">→</div>
        <div className="arch-column preferred">
          <h2>16 shard</h2>
          <div className="arch-visual parallel">{market.shards.map((count, index) => <span key={index} className={count ? "active" : ""} title={`Shard ${index + 1}: ${count} alıcı`}>{count}</span>)}</div>
          <p>Her alıcı kendi pozisyonuna ve bir shard sayacına yazar. Aynı shard’ı paylaşan işlemler çakışabilir.</p>
          {market.metrics.parallel !== null && <p><b>{market.metrics.parallel}</b> {market.mode === "preview" ? "eşzamanlı prova katılımı" : "stres testinde onaylanan katılım"}</p>}
        </div>
      </div>
    </section>
  );
}
