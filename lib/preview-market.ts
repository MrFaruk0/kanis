"use client";

import { useEffect, useState } from "react";
import {
  auctionMs, ceilingTl, defaultRules, emptyMetrics, merchantProfiles, minimumBuyers, shardCount,
  type MarketEvent, type Merchant, type Phase, type Rules,
} from "./market-types";

function newPreview() {
  return {
    phase: "open" as Phase, joined: false, shards: Array<number>(shardCount).fill(0),
    merchants: merchantProfiles.map((merchant): Merchant => ({ ...merchant, price: null, leading: false })),
    points: [{ ms: 0, price: ceilingTl }], events: [] as MarketEvent[],
    price: ceilingTl, startAt: 0, rebateClaimed: false, redeemed: false,
    voucher: null as string | null, parallel: null as number | null, refunded: false,
  };
}

type Preview = ReturnType<typeof newPreview>;
const previewBuyerShard = 10;

function withEvent(state: Preview, kind: MarketEvent["kind"], title: string, at: number, price?: number): Preview {
  const event: MarketEvent = { id: String(state.events.length + 1), title, kind, at, price };
  return { ...state, events: [event, ...state.events] };
}

function runBid(state: Preview, rules: Rules, at: number) {
  const last = state.merchants.findIndex(({ leading }) => leading);
  const candidates = state.merchants.map((merchant, index) => {
    const rule = merchant.id === "tekir" ? rules : { ...merchant, active: true };
    return { index, price: Math.max(rule.floor, state.price - rule.step), active: rule.active };
  }).filter((bid) => bid.active && bid.index !== last && state.price - bid.price >= 20);
  if (!candidates.length) return state;
  const bid = candidates.find(({ index }) => index > last) ?? candidates[0];
  const merchants = state.merchants.map((merchant, index) => ({
    ...merchant, leading: index === bid.index, price: index === bid.index ? bid.price : merchant.price,
  }));
  return withEvent({
    ...state, price: bid.price, merchants, points: [...state.points, { ms: at - state.startAt, price: bid.price }],
  }, "bid", merchants[bid.index].name, at, bid.price);
}

export function usePreviewMarket(enabled: boolean) {
  const [state, setState] = useState(newPreview);
  const [rules, setRules] = useState<Rules>(defaultRules);
  const [now, setNow] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const count = state.shards.reduce((total, buyers) => total + buyers, 0);
  const remainingMs = state.phase === "auction" ? Math.max(0, state.startAt + auctionMs - now) :
    state.phase === "open" ? auctionMs : 0;

  useEffect(() => {
    if (!enabled || state.phase !== "auction") return;
    const clock = setInterval(() => setNow(Date.now()), 80);
    const bids = setInterval(() => {
      const at = Date.now();
      if (at < state.startAt + auctionMs) setState((current) => runBid(current, rules, at));
    }, 670);
    const end = setTimeout(() => {
      const at = Date.now();
      setState((current) => current.price < ceilingTl
        ? withEvent({ ...current, phase: "settled" }, "finalize", "Pazarlık tamamlandı", at, current.price)
        : withEvent({ ...current, phase: "cancelled" }, "cancel", "Teklif gelmedi", at));
    }, Math.max(0, state.startAt + auctionMs - Date.now()));
    return () => { clearInterval(clock); clearInterval(bids); clearTimeout(end); };
  }, [enabled, rules, state.phase, state.startAt]);

  async function join() {
    if (state.phase !== "open" || state.joined || pending) return;
    const at = Date.now();
    setState((current) => {
      if (current.joined) return current;
      const shards = current.shards.map((value, index) => value + Number(index === previewBuyerShard));
      return withEvent({ ...current, joined: true, shards }, "join", "Alım havuzuna katıldın", at);
    });
    setNotice("Prova cüzdanın havuza katıldı.");
  }

  useEffect(() => {
    if (pending !== "50 alıcı katılıyor") return;
    let nextIndex = 0;
    const interval = setInterval(() => {
      const at = Date.now();
      const start = nextIndex;
      nextIndex = Math.min(nextIndex + 5, 50);
      const end = nextIndex;
      setState((current) => {
        const shards = [...current.shards];
        let next = current;
        for (let index = start; index < end; index++) {
          shards[(index * 11 + Math.floor(index / 7)) % shardCount]++;
          next = withEvent(next, "join", `Prova alıcısı ${index + 1}`, at);
        }
        return { ...next, shards, parallel: end };
      });
      if (end === 50) {
        clearInterval(interval);
        setPending(null);
        setNotice("50 prova alıcısı 16 depo bölümüne dağıtıldı.");
      }
    }, 95);
    return () => clearInterval(interval);
  }, [pending]);

  async function stress() {
    if (state.phase === "open" && state.parallel === null && !pending) setPending("50 alıcı katılıyor");
  }

  async function start() {
    if (state.phase !== "open" || count < minimumBuyers || pending) return;
    const at = Date.now();
    setError(null);
    setNow(at);
    setState((current) => withEvent({ ...current, phase: "auction", startAt: at }, "start", "Canlı pazarlık başladı", at));
  }

  async function claimRebate() {
    if (!state.joined || state.phase !== "settled" || state.rebateClaimed) return;
    const at = Date.now();
    setState((current) => withEvent({ ...current, rebateClaimed: true }, "rebate", "Fiyat farkı iade edildi", at, ceilingTl - current.price));
    setNotice("Prova iadesi alıcıya aktarıldı.");
  }

  async function claimRefund() {
    if (!state.joined || state.phase !== "cancelled" || state.refunded) return;
    const at = Date.now();
    setState((current) => withEvent({ ...current, refunded: true, joined: false }, "refund", "Depozito iade edildi", at, ceilingTl));
    setNotice("Prova depozitosu geri alındı.");
  }

  async function makeVoucher() {
    if (!state.joined || state.phase !== "settled" || state.redeemed || state.voucher) return;
    setState((current) => ({ ...current, voucher: `kanis-preview:${crypto.randomUUID()}` }));
  }

  async function redeem(payload = state.voucher ?? "") {
    if (!state.voucher || state.redeemed) return;
    if (payload.trim() !== state.voucher) {
      setError("Bu provaya ait geçerli bir QR kuponu gir.");
      return;
    }
    const at = Date.now();
    setError(null);
    setState((current) => withEvent({ ...current, redeemed: true, rebateClaimed: true },
      "redeem", "Esnaf ödemesi tamamlandı", at, current.price));
    setNotice("Prova ödemesi kazanan esnafa aktarıldı.");
  }

  async function reset() {
    setPending(null);
    setError(null);
    setNotice(null);
    setRules(defaultRules);
    setState(newPreview());
  }

  return {
    ...state, mode: "preview" as const, configured: true, count, minBuyers: minimumBuyers,
    shardBlocks: Array<null>(shardCount).fill(null), ceiling: ceilingTl, durationMs: auctionMs, remainingMs,
    pending, notice, error, address: null, contractAddress: null, balance: null, explorer: null, dealId: null,
    metrics: { ...emptyMetrics, transactions: state.events.length, parallel: state.parallel },
    rules, canOperate: true, canRedeem: true, joinClosed: state.phase !== "open",
    join, stress, start, finalize: async () => {}, claimRebate, claimRefund,
    makeVoucher, redeem, reset, updateRules: setRules,
  };
}
