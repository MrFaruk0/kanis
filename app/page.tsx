"use client";

import { useEffect, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChartLine, Check, CopySimple, QrCode, Stack } from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { usePreview } from "../lib/preview";
import { useLive } from "../lib/live";
import { testnetConfig, type ChainConfig } from "../lib/chain";
import type { Market, Mode, Phase } from "../lib/market";

const views = [
  { id: "auction", label: "Canlı Pazarlık", icon: ChartLine },
  { id: "pos", label: "Esnaf & POS", icon: QrCode },
  { id: "telemetry", label: "Monad Telemetri", icon: Stack },
] as const;

const sourceNames: Record<Mode, string> = {
  preview: "Tarayıcı provası", local: "Yerel EVM", testnet: "Monad Testnet",
};
const phaseNames: Record<Phase, string> = {
  loading: "Bağlanıyor", open: "Havuz açık", auction: "Canlı pazarlık",
  settled: "Tamamlandı", cancelled: "İptal edildi", defaulted: "Teslim süresi doldu",
};

const number = (n: number, digits = 0) => n.toLocaleString("tr-TR", { maximumFractionDigits: digits });
const tl = (n: number) => number(n) + " TL";
const mon = (n: number, market: Market) => number(n * Number(market.weiPerTl) / 1e18, 8) + " MON";
const short = (value: string) => value.slice(0, 6) + "…" + value.slice(-4);

export default function Page() {
  const [testnet] = useState(testnetConfig);
  const [testnetEnabled, setTestnetEnabled] = useState(false);
  const [local, setLocal] = useState<{ token: string; config: ChainConfig }>();
  const [operatorError, setOperatorError] = useState("");
  const config = local?.config ?? (testnetEnabled ? testnet : null);
  const preview = usePreview(!config);
  const live = useLive(config, local?.token ?? "");

  useEffect(() => {
    const fromHash = new URLSearchParams(location.hash.slice(1)).get("operator");
    const token = fromHash ?? sessionStorage.getItem("kanis-operator");
    if (!token) return;
    if (fromHash) history.replaceState(null, "", location.pathname + location.search);
    const controller = new AbortController();
    void fetch("/api/operator", { headers: { "x-kanis-operator": token }, signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Yerel operatör oturumu açılamadı.");
        const config = await response.json() as ChainConfig;
        sessionStorage.setItem("kanis-operator", token);
        setLocal({ token, config });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        sessionStorage.removeItem("kanis-operator");
        setOperatorError("Yerel operatör oturumu açılamadı.");
      });
    return () => controller.abort();
  }, []);

  return <Marketplace
    market={config ? live : { ...preview, error: preview.error || operatorError }}
    switchMode={testnet && !local ? () => setTestnetEnabled((enabled) => !enabled) : undefined}
  />;
}

function Marketplace({ market, switchMode }: { market: Market; switchMode?: () => void }) {
  const [tab, setTab] = useState<(typeof views)[number]["id"]>("auction");
  const source = sourceNames[market.mode];
  const joinLabel = market.joined ? "Havuza katıldın" : "Ortak alıma katıl";
  const JoinIcon = market.joined ? Check : ArrowUpRight;
  const feedback = market.error || market.pending || market.message;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span aria-hidden="true">K</span> KANİŞ</div>
        <div className="wallet">
          <span className={"source " + market.mode}><i />{source}</span>
          {switchMode && <button className="quiet" disabled={Boolean(market.pending)} onClick={switchMode}>{market.mode === "preview" ? "Testnet’e geç" : "Provaya dön"} <ArrowRight /></button>}
          {market.mode === "testnet" && <a className="quiet" href="https://faucet.monad.xyz/" target="_blank" rel="noreferrer">Test MON al <ArrowUpRight /></a>}
          {market.address && <CopyButton value={market.address} label={short(market.address)} suffix={market.balance ? market.balance + " MON" : ""} />}
        </div>
      </header>
      <section className="intro" aria-labelledby="title">
        <div>
          <p className="eyebrow">KÜLTEPE’DEN ERCİYES’E</p>
          <h1 id="title">Kayseri pazarlığı,<br /><em>zincirde.</em></h1>
          <p className="lede">Kayak paketini birlikte al. Havuz büyüdükçe yerel esnaf aynı sipariş için fiyat kırar. Kazanan fiyatla kayak yap, aradaki farkı geri al.</p>
          <div className="actions">
            <button className="primary" disabled={!market.canJoin || Boolean(market.pending)} onClick={market.join}>{joinLabel} <JoinIcon /></button>
            <button className="quiet" onClick={() => setTab("telemetry")}>Telemetriyi aç <ArrowRight /></button>
          </div>
        </div>
        <figure className="mountain">
          <figcaption><b>ERCİYES</b><span>TEKİR · KAYSERİ</span></figcaption>
        </figure>
      </section>
      <nav className="views" aria-label="Kaniş ekranları">
        {views.map(({ id, label, icon: Icon }) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={16} />{label}</button>
        ))}
      </nav>
      {feedback && <p role="status" className={"feedback" + (market.error ? " error" : "")}>{feedback}</p>}
      {tab === "auction" && <Auction market={market} joinLabel={joinLabel} />}
      {tab === "pos" && <Pos key={market.mode} market={market} />}
      {tab === "telemetry" && <Telemetry market={market} />}
      <footer>
        <span>Kaniş · {source}</span>
        <span>Fiyat ölçeği · 1.000 TL = {mon(1000, market)}</span>
        {market.contract && <span>{market.explorer
          ? <a href={market.explorer + "/address/" + market.contract} target="_blank" rel="noreferrer">Kontrat {short(market.contract)} <ArrowUpRight /></a>
          : "Kontrat " + short(market.contract)}</span>}
      </footer>
    </main>
  );
}

function CopyButton({ value, label, suffix }: { value: string; label: string; suffix?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return <button className="secondary copy" type="button" title={suffix ? value : undefined} onClick={() => void copy()}>
    {copied ? <Check /> : <CopySimple />} {copied ? "Kopyalandı" : label} {suffix && <b>{suffix}</b>}
  </button>;
}

function Auction({ market, joinLabel }: { market: Market; joinLabel: string }) {
  const progress = Math.min(100, Math.round(100 * market.count / market.minimum));
  const discount = market.ceiling - market.price;
  const opening = market.phase === "open";
  const bidding = market.phase === "auction";
  const busy = Boolean(market.pending);
  const refundable = market.joined && !market.redeemed && !market.refunded && ["cancelled", "defaulted"].includes(market.phase);
  const JoinIcon = market.joined ? Check : ArrowUpRight;

  return (
    <section className="dashboard" aria-label="Fırsat ve açık artırma">
      <div className="column">
        <article className="panel">
          <span className="kicker">TALEP HAVUZU</span>
          <h2>Günlük kayak paketi</h2>
          <p>Tekir · Ekipman dahil</p>
          <div className="pool-price"><span>Tavan fiyat</span><strong>{number(market.ceiling)} <small>TL</small></strong><span>{mon(market.ceiling, market)}</span></div>
          <div className="progress" role="progressbar" aria-label="Alıcı hedefine ulaşma" aria-valuenow={progress}><i style={{ width: progress + "%" }} /></div>
          <div className="pool-meta"><span><b>{market.count}</b> / {market.minimum} alıcı</span><span>%{progress}</span></div>
          <button className={"primary wide" + (market.joined ? " complete" : "")} disabled={!market.canJoin || busy} onClick={market.join}>
            {market.joined || opening || market.phase === "loading" ? joinLabel : "Katılım kapalı"} <JoinIcon />
          </button>
          <div className="shards">
            <span className="kicker">16 SHARD DAĞILIMI</span>
            <div className="shard-grid">{market.shards.map((count, index) => (
              <div key={index} data-filled={count > 0}><b>{String(index + 1).padStart(2, "0")}</b><span>{count}</span></div>
            ))}</div>
          </div>
        </article>
        {market.canOperate && opening && <article className="panel operator">
          <button className="secondary" disabled={market.metrics.seeded >= 50 || busy} onClick={market.stress}>50 alıcıyla stres testi <ArrowRight /></button>
          <button className="primary" disabled={market.count < market.minimum || busy} onClick={market.start}>Pazarlığı başlat <ArrowRight /></button>
        </article>}
        {market.mode === "preview" && <button className="quiet reset" onClick={market.reset}>Provayı sıfırla</button>}
      </div>

      <article className="panel waterfall">
        <div className="panel-heading">
          <div><span className="kicker">TERS AÇIK ARTIRMA</span><h2>Fiyat şelalesi</h2><p>{phaseNames[market.phase]}</p></div>
          <div className={"clock" + (bidding ? " active" : "")}><span>{bidding ? "KALAN SÜRE" : "İHALE SÜRESİ"}</span><b>{number((bidding ? market.remaining : market.duration) / 1000, 1)} <small>sn</small></b></div>
        </div>
        <div className="chart-meta"><span>{discount > 0 ? "En iyi teklif" : "Tavan"} <strong>{tl(market.price)}</strong></span><span>{mon(market.price, market)}</span></div>
        <PriceChart market={market} />
        <div className="savings"><ArrowDownRight size={20} /><span>ALICI BAŞINA İNDİRİM</span><strong>{tl(discount)}</strong><b>%{number(100 * discount / market.ceiling)}</b></div>
        <div className="offers">
          <span className="kicker">ESNAF TEKLİFLERİ</span>
          {market.offers.map((offer) => <div className={"offer" + (offer.leading ? " leader" : "")} key={offer.name}>
            <span className="initials" aria-hidden="true">{offer.initials}</span>
            <div>{offer.name}<small>{offer.leading ? "Teminat kilitli" : offer.price === null ? "Teklif bekleniyor" : "Önceki teklif"}</small></div>
            <b>{offer.price === null ? "—" : tl(offer.price)}</b>
            {offer.leading && <em>LİDER</em>}
          </div>)}
        </div>
        {bidding && market.remaining === 0 && market.mode !== "preview" && <button className="secondary wide" disabled={busy} onClick={market.close}>Pazarlığı kapat <ArrowRight /></button>}
        {refundable && <button className="secondary wide" disabled={busy} onClick={market.refund}>Depozitoyu iade al <ArrowRight /></button>}
      </article>

      <div className="column side">
        <article className="panel">
          <div className="panel-heading"><div><span className="kicker">{market.mode === "preview" ? "PROVA AKIŞI" : "ZİNCİR AKIŞI"}</span><h2>İşlem günlüğü</h2></div>
            <span className="live"><i />{market.metrics.latestBlock === null ? market.mode === "preview" ? "PROVA" : "RPC" : "#" + number(market.metrics.latestBlock)}</span>
          </div>
          <div className="stream">
            {!market.entries.length && <p>Katılımlar ve teklifler burada görünecek.</p>}
            {market.entries.slice(0, 12).map((entry) => <div className="entry" key={entry.id}>
              <i data-kind={entry.kind} />
              <div>{entry.href ? <a href={entry.href} target="_blank" rel="noreferrer">{entry.title} ↗</a> : entry.title}
                <small>{entry.block === undefined ? "Prova" : "Blok #" + number(entry.block)}{entry.receiptMs === undefined ? "" : " · " + entry.receiptMs + " ms"}</small>
              </div>
              {entry.price !== undefined && <b>{tl(entry.price)}</b>}
            </div>)}
          </div>
        </article>
        <article className="panel facts">
          <span className="kicker">TAHSİLAT</span>
          <div><strong>0 <small>TL</small></strong><span>platform komisyonu</span></div>
          <div><strong>%15</strong><span>satıcı teminatı</span></div>
        </article>
      </div>
    </section>
  );
}

function PriceChart({ market }: { market: Market }) {
  const width = 520;
  const height = 164;
  const floor = Math.min(market.price, Math.floor(market.ceiling * 0.65));
  const x = (ms: number) => Math.min(width, width * ms / market.duration);
  const y = (price: number) => 12 + (height - 24) * (market.ceiling - price) / Math.max(1, market.ceiling - floor);
  const last = market.points.at(-1);
  const cursor = market.phase === "auction" ? x(Math.max(last?.elapsed ?? 0, market.duration - market.remaining)) : width;
  const steps = market.points.slice(1).map(({ elapsed, price }) => "H " + x(elapsed) + " V " + y(price)).join(" ");
  const priceLine = "M 0 " + y(market.ceiling) + " " + steps + " H " + cursor;

  return <div className="chart">
    <div className="scale"><span>{number(market.ceiling)}</span><span>{tl(floor)}</span></div>
    <div className="plot">
      <svg viewBox="0 0 520 164" preserveAspectRatio="none" role="img" aria-label={"Teklif zaman grafiği, güncel fiyat " + tl(market.price)}>
        <defs><linearGradient id="price-area" x2="0" y2="1"><stop stopColor="#e2a856" stopOpacity=".24" /><stop offset="1" stopColor="#e2a856" stopOpacity="0" /></linearGradient></defs>
        <path d={priceLine + " V " + height + " H 0 Z"} fill="url(#price-area)" />
        <path d={priceLine} fill="none" stroke="var(--gold)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {last && market.points.length > 1 && <circle cx={Math.min(width - 4, cursor)} cy={y(last.price)} r="4" fill="var(--green)" />}
      </svg>
      <div className="ticks"><span>0 sn</span><span>{number(market.duration / 2000)} sn</span><span>{number(market.duration / 1000)} sn</span></div>
    </div>
  </div>;
}

function Pos({ market }: { market: Market }) {
  const [payload, setPayload] = useState("");
  const winner = market.offers.find((offer) => offer.leading);
  const settled = market.phase === "settled";
  const eligible = settled && market.joined && !market.redeemed && !market.pending;
  const qr = market.redeemed ? "" : market.voucher;
  const tender = payload.trim() || qr;

  return <section className="pos" aria-label="Kupon ve POS">
    <article className="phone">
      <div className="notch" aria-hidden="true" />
      <div className="phone-top"><span>ALICI CÜZDANI</span><span>{market.mode === "preview" ? "PROVA" : "KANİŞ"}</span></div>
      <div className="phone-body">
        <span className="kicker">ERCİYES TEKİR</span><h2>Kayak kuponu</h2>
        <p>{winner?.name ?? "Kazanan esnaf bekleniyor"}</p>
        <div className="coupon-price">
          <span>{market.redeemed ? "Ödenen tutar" : "Kupon tutarı"}</span><strong>{winner ? tl(market.price) : "—"}</strong>
          {settled && <em>{tl(market.ceiling - market.price)} {market.rebated ? "iade edildi" : "fiyat farkı"}</em>}
        </div>
        <div className="qr">
          {qr ? <><QRCodeSVG value={qr} size={168} marginSize={4} bgColor="#f4f0e8" fgColor="#111318" title="Kaniş kayak kuponu" /><small>{market.mode === "preview" ? "Prova kuponu" : "İmzalı kupon"}</small></>
            : <><QrCode size={44} /><small>{market.redeemed ? "Kupon kullanıldı" : "Kupon oluşturulmadı"}</small></>}
        </div>
        <div className="coupon-actions">
          <button className="quiet" disabled={!eligible || market.rebated} onClick={market.rebate}>Fiyat farkını al</button>
          <button className="quiet" disabled={!eligible || Boolean(qr)} onClick={market.issue}>QR kuponu oluştur</button>
          {qr && <CopyButton value={qr} label="Kupon metnini kopyala" />}
        </div>
      </div>
    </article>
    <div className="pos-side">
      <span className="kicker">ESNAF POS</span><h2>Teslimatı<br /><em>tamamla.</em></h2>
      <p className="lede">Kuponu okuttuktan sonra kazanan esnaf sipariş tutarını tahsil eder.</p>
      {market.canOperate && <div className="panel rules">
        <div className="rule-title"><span className="initials">TO</span>
          <div><b>Tekir Outdoor</b><small>Teklif ajanı</small></div>
          <button className="switch" aria-label="Otonom teklif" aria-pressed={market.rules.active} disabled={market.phase !== "open"} onClick={() => market.configure({ ...market.rules, active: !market.rules.active })} />
        </div>
        <div className="rule-grid">
          <label>Taban (TL)<input type="number" min="1" max="999" value={market.rules.floor} disabled={market.phase !== "open"} onChange={(e) => market.configure({ ...market.rules, floor: Number(e.target.value) })} /></label>
          <label>Adım (TL)<input type="number" min="20" max="999" value={market.rules.step} disabled={market.phase !== "open"} onChange={(e) => market.configure({ ...market.rules, step: Number(e.target.value) })} /></label>
        </div>
      </div>}
      <label className="payload">Kupon metni<input value={payload} onChange={(e) => setPayload(e.target.value)} autoComplete="off" maxLength={700} placeholder="QR tarayıcıdan çıkan metni yapıştır" /></label>
      <button className={"primary wide" + (market.redeemed ? " complete" : "")} disabled={!market.canRedeem || !settled || !tender || market.redeemed || Boolean(market.pending)} onClick={() => market.redeem(tender)}>
        {market.redeemed ? <>Ödeme tamamlandı <Check /></> : <>QR kuponuyla tahsil et <ArrowUpRight /></>}
      </button>
      <div className="settlement"><span>{market.redeemed ? "Esnaf tahsilatı" : market.mode === "testnet" ? "Kazanan esnafın testnet cüzdanı gerekir." : "Tahsilat bekleniyor"}</span>
        {market.redeemed && <strong>+{tl(market.price)} <small>· {mon(market.price, market)}</small></strong>}
      </div>
    </div>
  </section>;
}

function Telemetry({ market }: { market: Market }) {
  const { metrics } = market;
  const rows = [
    ["Ortalama blok aralığı", metrics.blockMs, "ms", 0],
    ["Ortalama RPC makbuz süresi", metrics.receiptMs, "ms", 0],
    [market.mode === "preview" ? "Prova olayları" : "Gözlenen zincir işlemleri", metrics.transactions, "", 0],
    ["Ortalama ağ ücreti", metrics.networkFee, "MON", 6],
  ] as const;

  return <section aria-label="Ağ telemetrisi" className="telemetry">
    <header><div><span className="eyebrow">{sourceNames[market.mode].toLocaleUpperCase("tr-TR")}</span><h2>İşlem telemetrisi</h2></div>
      <p>Makbuz süresi, gönderimden RPC’nin işlem sonucunu bildirmesine kadar ölçülür. Konsensüs finality metriği ayrı bir ölçüm gerektirir.</p>
    </header>
    <div className="telemetry-cards">{rows.map(([label, value, unit, digits]) => (
      <article className="panel" key={label}><span>{label}</span><strong>{value === null ? "—" : number(value, digits)} <small>{value === null ? "" : unit}</small></strong>
        <small>{value === null ? "Örnek bekleniyor" : market.mode === "preview" ? "Simülasyon" : "RPC örneği"}</small></article>
    ))}</div>
    <div className="architecture">
      <article className="panel"><h2>Tek sayaç</h2><div className="visual"><code>buyerCount++</code></div><p>Tüm katılımlar aynı sayaç slotuna yazar. Bu slot eşzamanlı işlemler için ortak çakışma noktasıdır.</p></article>
      <span className="architecture-arrow" aria-hidden="true">→</span>
      <article className="panel"><h2>16 shard</h2><div className="visual"><div className="shard-grid">{market.shards.map((count, index) => <div key={index} data-filled={count > 0} title={"Shard " + (index + 1) + ": " + count + " alıcı"}>{count}</div>)}</div></div>
        <p>Her alıcı kendi pozisyonuna ve bir shard sayacına yazar. Aynı shard’ı paylaşan işlemler çakışabilir.</p>
        {metrics.seeded > 0 && <p><b>{metrics.seeded}</b> {market.mode === "preview" ? "eşzamanlı prova katılımı" : "stres testinde onaylanan katılım"}</p>}
      </article>
    </div>
  </section>;
}
