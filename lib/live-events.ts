import { decodeEventLog, type Log } from "viem";
import { toTl } from "./chain";
import { marketAbi } from "./market-abi";
import type { MarketEvent } from "./market-types";

type EventBase = Pick<MarketEvent, "id" | "at" | "hash" | "block">;
export type DecodedEvent = {
  event: MarketEvent;
  shard?: number;
  merchant?: string;
};

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function decodeMarketEvent(log: Log, dealId: bigint, at: number, merchantNames: Record<string, string>) {
  if (!log.transactionHash || log.logIndex === null || log.blockNumber === null) return;
  try {
    const result = decodeEventLog({ abi: marketAbi, data: log.data, topics: log.topics, strict: true });
    if (!("dealId" in result.args) || result.args.dealId !== dealId) return;
    const base: EventBase = {
      id: `${log.transactionHash}:${log.logIndex}`, at, hash: log.transactionHash, block: Number(log.blockNumber),
    };
    switch (result.eventName) {
      case "BuyerJoined":
        return { event: { ...base, kind: "join", title: `${short(result.args.buyer)} katıldı` }, shard: result.args.shard } satisfies DecodedEvent;
      case "AuctionStarted":
        return { event: { ...base, kind: "start", title: "Canlı pazarlık başladı" } } satisfies DecodedEvent;
      case "ReverseBidPlaced": {
        const merchant = result.args.merchant.toLowerCase();
        return { event: {
          ...base, kind: "bid", title: merchantNames[merchant] ?? short(merchant), price: toTl(result.args.unitPrice),
        }, merchant } satisfies DecodedEvent;
      }
      case "AuctionFinalized":
        return { event: {
          ...base, kind: result.args.status === 3 ? "cancel" : "finalize",
          title: result.args.status === 3 ? "Fırsat iptal edildi" : "Pazarlık tamamlandı",
          price: result.args.status === 3 ? undefined : toTl(result.args.winningPrice),
        } } satisfies DecodedEvent;
      case "VoucherRedeemed":
        return { event: { ...base, kind: "redeem", title: "Kupon tahsil edildi", price: toTl(result.args.price) } } satisfies DecodedEvent;
      case "RebateClaimed":
        return { event: { ...base, kind: "rebate", title: "Fiyat farkı iade edildi", price: toTl(result.args.amount) } } satisfies DecodedEvent;
      case "DefaultRefundClaimed":
      case "CancelledRefundClaimed":
        return { event: { ...base, kind: "refund", title: "Depozito iade edildi" } } satisfies DecodedEvent;
    }
  } catch {
    return;
  }
}
