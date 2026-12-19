import React from "react";
import {
  AbsoluteFill, Composition, Easing, Html5Audio, Img, OffthreadVideo, Sequence,
  interpolate, registerRoot, staticFile, useCurrentFrame, useVideoConfig,
} from "remotion";
import { QRCodeSVG } from "qrcode.react";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import film from "../film.json";
import captions from "../../.kanis/video/media/captions.json";
import stats from "../../.kanis/video/media/stats.json";
import "./style.css";

const fps = 30;
const website = "https://kanis-one.vercel.app";
const duration = film.reduce((sum, scene) => sum + scene.seconds * fps, 0);
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" };
const ease = { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) };
const bidPrices = [1000, 940, 910, 870, 810, 780, 740, 710];

function Brand({ context, violet = false }) {
  return <header className="topline">
    <div className="brand"><span>K</span><b>KANİŞ</b></div>
    <span className={"context" + (violet ? " violet" : "")}>{context}</span>
  </header>;
}

function Rise({ children, at = 0, className }) {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [at, at + 16], [0, 1], ease);
  const y = interpolate(frame, [at, at + 20], [23, 0], ease);
  return <div className={className} style={{ opacity, translate: "0 " + y + "px" }}>{children}</div>;
}

const landscapes = {
  kultepe: {
    image: "kultepe.webp", theme: "clay", context: "KAYSERİ / KÜLTEPE", kicker: "KİL TABLETLERDEN",
    title: <>Ticaretin<br /><em>kaydı.</em></>, caption: "Kültepe’nin tüccar arşivlerinden ilhamla.",
  },
  erciyes: {
    image: "erciyes.webp", theme: "snow", context: "ERCİYES / TEKİR", kicker: "GÜNLÜK KAYAK + EKİPMAN",
    title: <>Birlikte<br /><em>alalım.</em></>, caption: "Bir alıcı havuzu. Aynı siparişe teklif veren yerel esnaf.",
  },
  close: {
    image: "erciyes.webp", theme: "snow", context: "CANLI TARAYICI PROVASI", kicker: "KÜLTEPE’DEN ERCİYES’E",
    title: <>Kaniş<em>.</em></>, caption: "Erciyes’te kendi pazarlığını başlat.",
  },
};

function Landscape({ id }) {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const data = landscapes[id];
  const zoom = interpolate(frame, [0, durationInFrames], [1.02, 1.105], clamp);
  const opacity = id === "close"
    ? interpolate(frame, [durationInFrames - 15, durationInFrames - 1], [1, 0], clamp)
    : 1;

  return <AbsoluteFill className={"landscape " + data.theme} style={{ opacity }}>
    <Img className="backdrop" src={staticFile(data.image)} style={{ scale: zoom }} />
    <div className="shade" />
    <Brand context={data.context} />
    <div className="hero">
      <Rise><div className="eyebrow">{data.kicker}</div></Rise>
      <Rise at={8}><h1>{data.title}</h1></Rise>
      <Rise at={20}><p>{data.caption}</p></Rise>
    </div>
    {id === "kultepe" && <p className="image-note">Temsili tablet görseli</p>}
    {id === "close" && <Rise at={22} className="website">
      <QRCodeSVG value={website} size={108} marginSize={2} bgColor="#f4f0e8" fgColor="#111318" />
      <div><span>DEMOYU AÇ</span><b>kanis-one.vercel.app</b></div>
    </Rise>}
  </AbsoluteFill>;
}

const demos = {
  pool: { title: <>Talep<br />havuzu</>, name: "Talep havuzu", label: "Tavan fiyat", value: "1.000 TL" },
  auction: { title: <>Ters açık<br />artırma</>, name: "Ters açık artırma", label: "Pazarlık süresi", value: "20 sn", note: "Hızlandırılmış ekran kaydı" },
  pos: { title: <>Teslimat<br />ve tahsilat</>, name: "Esnaf POS", label: "Kasada", value: "QR kupon" },
  telemetry: { title: <>İşlem<br />telemetrisi</>, name: "İşlem telemetrisi", label: "Dolu shard", value: "16 / 16" },
};

function Demo({ id }) {
  const info = demos[id];
  return <AbsoluteFill className="demo">
    <Brand context="TARAYICI PROVASI" violet={id === "telemetry"} />
    <Rise className="demo-side"><h2>{info.title}</h2>
      <div className="demo-value">{info.label}<strong>{info.value}</strong></div>
      {info.note && <small>{info.note}</small>}
    </Rise>
    <div className="window">
      <div className="window-bar"><i /><i /><i /><span>kanis-one.vercel.app / {info.name}</span></div>
      <OffthreadVideo className="screen" muted src={staticFile(id + ".mp4")} />
    </div>
  </AbsoluteFill>;
}

function Price() {
  const frame = useCurrentFrame();
  const x = (index) => 34 + index * 131;
  const y = (price) => 330 - (price - 700) * 0.94;
  const path = bidPrices.reduce((line, price, index) => !index
    ? "M " + x(index) + " " + y(price)
    : line + " H " + x(index) + " V " + y(price), "");
  const reveal = interpolate(frame, [12, 87], [0, 970], ease);
  const visiblePrice = Math.round(interpolate(frame, [14, 82], [1000, 710], ease));
  const renderPrice = visiblePrice.toLocaleString("tr-TR");

  return <AbsoluteFill className="price-scene">
    <Brand context="TARAYICI PROVASI / SONUÇ" />
    <div className="result">
      <Rise className="price-text"><span className="eyebrow">KAZANAN GRUP FİYATI</span>
        <div className="price-value">{renderPrice}<small> TL</small></div>
        <p>Alıcı başına <b>290 TL</b> fiyat farkı</p>
      </Rise>
      <div className="chart">
        <svg width="1090" height="410" viewBox="0 0 1090 410" aria-label="Fiyat şelalesi">
          <defs>
            <linearGradient id="fill" x2="0" y2="1"><stop stopColor="#f7bf7b" stopOpacity=".22" /><stop offset="1" stopColor="#f7bf7b" stopOpacity="0" /></linearGradient>
            <clipPath id="reveal"><rect width={reveal} height="375" /></clipPath>
          </defs>
          {[1000, 900, 800, 700].map((price) => <g key={price}>
            <path d={"M 34 " + y(price) + " H 1000"} stroke="#e1bb8a" strokeOpacity=".23" strokeDasharray="4 8" />
            <text x="1020" y={y(price) + 7}>{price.toLocaleString("tr-TR")}</text>
          </g>)}
          <g clipPath="url(#reveal)">
            <path d={path + " V 350 H " + x(0) + " Z"} fill="url(#fill)" />
            <path d={path} fill="none" stroke="#f7bf7b" strokeWidth="4" strokeLinejoin="round" />
            {bidPrices.map((price, index) => <circle key={price} cx={x(index)} cy={y(price)} r={index === 7 ? 9 : 4} fill="#f7bf7b" />)}
          </g>
          <text x="34" y="387">TAVAN</text><text x="950" y="387" textAnchor="end">7. TEKLİF</text>
        </svg>
      </div>
    </div>
  </AbsoluteFill>;
}

function Shards() {
  return <AbsoluteFill className="proof">
    <Brand context="TARAYICI PROVASI / SHARD DAĞILIMI" violet />
    <div className="proof-layout">
      <Rise className="proof-stats">
        <span className="eyebrow">ORTAK ALIM HAVUZU</span>
        <h2>{stats.buyers} <em>alıcı</em><br />{stats.shards.length} <em>shard</em></h2>
        <p>Yerel EVM’de imzalı kupon tahsilatı ve fiyat farkı iadesi doğrulandı.</p>
      </Rise>
      <div className="grid">
        {stats.shards.map((buyers, index) => <Rise className="slot" at={6 + index * 2} key={index}>
          <span>{String(index + 1).padStart(2, "0")}</span><b>{buyers}</b>
        </Rise>)}
      </div>
    </div>
  </AbsoluteFill>;
}

function Scene({ id }) {
  if (id in landscapes) return <Landscape id={id} />;
  if (id === "price") return <Price />;
  if (id === "telemetry") return <>
    <Sequence durationInFrames={9 * fps}><Demo id={id} /></Sequence>
    <Sequence from={9 * fps}><Shards /></Sequence>
  </>;
  return <Demo id={id} />;
}

function Subtitles() {
  const time = useCurrentFrame() / fps;
  const cue = captions.find((item) => time >= item.start && time < item.end);
  return cue ? <aside className="subtitle"><span>{cue.text}</span></aside> : null;
}

function Film() {
  let from = 0;
  return <AbsoluteFill className="film">
    <Html5Audio src={staticFile("mix.m4a")} />
    {film.map((scene) => {
      const start = from;
      const frames = scene.seconds * fps;
      from += frames;
      return <Sequence key={scene.id} name={scene.id} from={start} durationInFrames={frames}>
        <Scene id={scene.id} />
      </Sequence>;
    })}
    <Subtitles />
  </AbsoluteFill>;
}

registerRoot(() => <Composition id="Kanis" component={Film} width={1920} height={1080} durationInFrames={duration} fps={fps} />);
