export const ceiling = 1_000;
export const minimumBuyers = 20;
export const auctionDuration = 20_000;
export const shardCount = 16;
export const bidStep = 20;
export const previewWeiPerTl = 10_000_000_000_000n;

export const merchantProfiles = [
  { name: "Erciyes Kayak Evi", initials: "EK", floor: 760, step: 60 },
  { name: "Tekir Outdoor", initials: "TO", floor: 710, step: 30 },
  { name: "Talas Spor", initials: "TS", floor: 730, step: 40 },
] as const;

export type Phase = "loading" | "open" | "auction" | "settled" | "cancelled" | "defaulted";
export type Mode = "preview" | "local" | "testnet";
export type Rules = { active: boolean; floor: number; step: number };
export type Offer = { name: string; initials: string; price: number | null; leading: boolean };
export type Point = { elapsed: number; price: number };
export type Entry = {
  id: string;
  kind: "join" | "bid" | "start" | "finish" | "rebate" | "redeem" | "refund";
  title: string;
  price?: number;
  block?: number;
  href?: string;
  receiptMs?: number;
};

export const defaultRules: Rules = { active: true, floor: 710, step: 30 };

export type Metrics = {
  blockMs: number | null;
  receiptMs: number | null;
  transactions: number;
  networkFee: number | null;
  latestBlock: number | null;
  seeded: number;
};

export const emptyMetrics: Metrics = {
  blockMs: null, receiptMs: null, transactions: 0, networkFee: null, latestBlock: null, seeded: 0,
};

export type Market = {
  mode: Mode;
  phase: Phase;
  ceiling: number;
  price: number;
  count: number;
  minimum: number;
  duration: number;
  remaining: number;
  shards: number[];
  offers: Offer[];
  points: Point[];
  entries: Entry[];
  joined: boolean;
  rebated: boolean;
  redeemed: boolean;
  refunded: boolean;
  voucher: string;
  rules: Rules;
  pending: string;
  message: string;
  error: string;
  metrics: Metrics;
  address?: string;
  balance?: string;
  contract?: string;
  explorer?: string;
  canJoin: boolean;
  canOperate: boolean;
  canRedeem: boolean;
  weiPerTl: bigint;
  join: () => void;
  stress: () => void;
  start: () => void;
  close: () => void;
  rebate: () => void;
  issue: () => void;
  redeem: (payload: string) => void;
  refund: () => void;
  reset: () => void;
  configure: (rules: Rules) => void;
};
