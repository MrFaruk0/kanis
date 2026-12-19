"use client";

import { useEffect, useReducer } from "react";
import {
  auctionDuration, bidStep, ceiling, defaultRules, emptyMetrics, merchantProfiles,
  minimumBuyers, previewWeiPerTl, shardCount,
  type Entry, type Market, type Offer, type Phase, type Point, type Rules,
} from "./market";

const batchSize = 5;
const stressSize = 50;
const stressInterval = 95;
const bidInterval = 670;

function initial() {
  return {
    phase: "open" as Phase,
    price: ceiling,
    shards: Array<number>(shardCount).fill(0),
    offers: merchantProfiles.map(({ name, initials }): Offer => ({ name, initials, price: null, leading: false })),
    points: [{ elapsed: 0, price: ceiling }] as Point[],
    entries: [] as Entry[],
    joined: false, rebated: false, redeemed: false, refunded: false, voucher: "",
    rules: defaultRules, message: "", error: "",
    elapsed: 0, nextBid: bidInterval, auctionAt: 0, seedAt: 0, seeded: 0,
  };
}

type State = ReturnType<typeof initial>;
type Action =
  | { type: "join" | "rebate" | "refund" | "reset" }
  | { type: "stress" | "start" | "tick"; now: number }
  | { type: "issue" | "redeem"; payload: string }
  | { type: "configure"; rules: Rules };

function withEntry(state: State, kind: Entry["kind"], title: string, price?: number): State {
  const entry = { id: String(state.entries.length), kind, title, price };
  return { ...state, entries: [entry, ...state.entries] };
}

function occupy(state: State, index: number) {
  return state.shards.map((count, shard) => count + Number(shard === index));
}

function simulateBid(state: State, elapsed: number): State {
  const leader = state.offers.findIndex((offer) => offer.leading);
  for (let offset = 1; offset <= merchantProfiles.length; offset++) {
    const index = (leader + offset) % merchantProfiles.length;
    if (index === leader) break;
    const profile = merchantProfiles[index];
    if (index === 1 && !state.rules.active) continue;
    const { floor, step } = index === 1 ? state.rules : profile;
    const price = Math.max(floor, state.price - step);
    if (state.price - price < bidStep) continue;
    const offers = state.offers.map((offer, candidate) => ({
      ...offer,
      leading: candidate === index,
      price: candidate === index ? price : offer.price,
    }));
    return withEntry({ ...state, offers, price, points: [...state.points, { elapsed, price }] }, "bid", profile.name, price);
  }
  return state;
}

function tick(state: State, now: number): State {
  if (state.seedAt) {
    const target = Math.min(stressSize, Math.floor((now - state.seedAt) / stressInterval) * batchSize);
    if (target <= state.seeded) return state;
    let next = state;
    for (let i = state.seeded; i < target; i++) {
      const shard = (i * 11 + Math.floor(i / 7)) % shardCount;
      next = withEntry({ ...next, shards: occupy(next, shard) }, "join", "Prova alıcısı " + (i + 1));
    }
    return {
      ...next, seeded: target, seedAt: target === stressSize ? 0 : state.seedAt,
      message: target === stressSize ? "50 prova alıcısı 16 sharda dağıtıldı." : "",
    };
  }

  if (state.phase !== "auction") return state;
  const elapsed = Math.min(auctionDuration, now - state.auctionAt);
  let next = { ...state, elapsed };
  while (next.nextBid <= elapsed && next.nextBid < auctionDuration) {
    next = { ...simulateBid(next, next.nextBid), nextBid: next.nextBid + bidInterval };
  }
  if (elapsed !== auctionDuration) return next;
  return next.price === ceiling
    ? withEntry({ ...next, phase: "cancelled" }, "finish", "Teklif gelmedi")
    : withEntry({ ...next, phase: "settled" }, "finish", "Pazarlık tamamlandı", next.price);
}

function reducer(state: State, action: Action): State {
  const open = state.phase === "open" && !state.seedAt;
  const entitled = state.phase === "settled" && state.joined && !state.redeemed;
  switch (action.type) {
    case "reset":
      return initial();
    case "configure":
      return open ? { ...state, rules: action.rules } : state;
    case "join":
      return open && !state.joined
        ? withEntry({ ...state, joined: true, shards: occupy(state, 10), message: "Prova cüzdanın havuza katıldı." }, "join", "Alım havuzuna katıldın")
        : state;
    case "stress":
      return open && !state.seeded ? { ...state, seedAt: action.now, message: "" } : state;
    case "start": {
      const count = state.shards.reduce((sum, value) => sum + value, 0);
      if (!open || count < minimumBuyers) return state;
      if (state.rules.floor < 1 || state.rules.floor >= ceiling || state.rules.step < bidStep || state.rules.step >= ceiling) {
        return { ...state, error: "Esnaf tabanı 1–999 TL, teklif adımı 20–999 TL olmalı." };
      }
      return withEntry({ ...state, phase: "auction", auctionAt: action.now, message: "", error: "" }, "start", "Canlı pazarlık başladı");
    }
    case "tick":
      return tick(state, action.now);
    case "rebate":
      return entitled && !state.rebated
        ? withEntry({ ...state, rebated: true, error: "", message: "Prova iadesi alıcıya aktarıldı." }, "rebate", "Fiyat farkı iade edildi", ceiling - state.price)
        : state;
    case "issue":
      return entitled && !state.voucher ? { ...state, voucher: action.payload, error: "" } : state;
    case "redeem":
      if (!entitled) return state;
      if (!state.voucher || action.payload.trim() !== state.voucher) {
        return { ...state, error: "Bu provaya ait geçerli bir QR kuponu gir." };
      }
      return withEntry({ ...state, redeemed: true, rebated: true, error: "", message: "Prova ödemesi kazanan esnafa aktarıldı." }, "redeem", "Esnaf ödemesi tamamlandı", state.price);
    case "refund":
      return state.phase === "cancelled" && state.joined && !state.refunded
        ? withEntry({ ...state, refunded: true, message: "Prova depozitosu geri alındı." }, "refund", "Depozito iade edildi", ceiling)
        : state;
  }
}

export function usePreview(enabled: boolean): Market {
  const [state, dispatch] = useReducer(reducer, undefined, initial);
  const ticking = Boolean(state.seedAt || state.phase === "auction");

  useEffect(() => {
    if (!enabled || !ticking) return;
    const timer = window.setInterval(() => dispatch({ type: "tick", now: Date.now() }), 80);
    return () => window.clearInterval(timer);
  }, [enabled, ticking]);

  return {
    ...state,
    mode: "preview",
    ceiling,
    count: state.shards.reduce((sum, value) => sum + value, 0),
    minimum: minimumBuyers,
    duration: auctionDuration,
    remaining: auctionDuration - state.elapsed,
    pending: state.seedAt ? "50 alıcı katılıyor" : "",
    metrics: { ...emptyMetrics, seeded: state.seeded, transactions: state.entries.length },
    canJoin: state.phase === "open" && !state.joined && !state.seedAt,
    canOperate: true,
    canRedeem: true,
    weiPerTl: previewWeiPerTl,
    join: () => dispatch({ type: "join" }),
    stress: () => dispatch({ type: "stress", now: Date.now() }),
    start: () => dispatch({ type: "start", now: Date.now() }),
    close: () => {},
    rebate: () => dispatch({ type: "rebate" }),
    issue: () => dispatch({ type: "issue", payload: "kanis-preview:" + crypto.randomUUID() }),
    redeem: (payload) => dispatch({ type: "redeem", payload }),
    refund: () => dispatch({ type: "refund" }),
    reset: () => dispatch({ type: "reset" }),
    configure: (rules) => dispatch({ type: "configure", rules }),
  };
}
