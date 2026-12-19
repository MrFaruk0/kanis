export type Phase = "open" | "auction" | "settled" | "cancelled" | "defaulted" | "loading";

export type MarketEvent = {
  id: string;
  kind: "join" | "bid" | "start" | "finalize" | "rebate" | "redeem" | "cancel" | "refund";
  title: string;
  price?: number;
  block?: number;
  hash?: string;
  latencyMs?: number;
  at: number;
};

export type Rules = { floor: number; step: number; active: boolean };
export type Merchant = { id: string; name: string; floor: number; step: number; price: number | null; leading: boolean; address?: string };
export type Metrics = {
  blockMs: number | null;
  receiptMs: number | null;
  transactions: number;
  parallel: number | null;
  averageFeeMon: number | null;
  latestBlock: number | null;
};

export const merchantProfiles = [
  { id: "erciyes", name: "Erciyes Kayak Evi", floor: 760, step: 60 },
  { id: "tekir", name: "Tekir Outdoor", floor: 710, step: 30 },
  { id: "talas", name: "Talas Spor", floor: 730, step: 40 },
] as const;

export const emptyMetrics: Metrics = {
  blockMs: null, receiptMs: null, transactions: 0, parallel: null, averageFeeMon: null, latestBlock: null,
};
export const defaultRules: Rules = { floor: 710, step: 30, active: true };
export const ceilingTl = 1_000;
export const minimumBuyers = 20;
export const auctionMs = 20_000;
export const shardCount = 16;
