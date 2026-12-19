"use client";

import { useEffect, useRef, useState } from "react";
import { createWalletClient, custom, formatEther, isAddress, zeroAddress, type EIP1193Provider, type Hex, type LocalAccount, type Log } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { makeClient, toTl, writeMarket } from "./chain";
import { marketAbi } from "./market-abi";
import { decodeMarketEvent, type DecodedEvent } from "./live-events";
import { makeVoucher as signVoucher, parseVoucher } from "./voucher";
import {
  auctionMs, ceilingTl, defaultRules, emptyMetrics, merchantProfiles, minimumBuyers, shardCount,
  type MarketEvent, type Merchant, type Metrics, type Phase, type Rules,
} from "./market-types";

const mode = process.env.NEXT_PUBLIC_KANIS_MODE === "local" ? "local" : "testnet";
const client = makeClient(mode, process.env.NEXT_PUBLIC_KANIS_RPC || undefined);
const address = process.env.NEXT_PUBLIC_KANIS_CONTRACT;
const contractAddress = address && isAddress(address) ? address : null;
const id = process.env.NEXT_PUBLIC_KANIS_DEAL_ID ?? "1";
const dealId = /^[1-9]\d{0,18}$/.test(id) ? BigInt(id) : 0n;
const startBlockValue = process.env.NEXT_PUBLIC_KANIS_FROM_BLOCK;
const fromBlock = startBlockValue && /^\d{1,18}$/.test(startBlockValue) ? BigInt(startBlockValue) : null;
const configured = Boolean(contractAddress && dealId && fromBlock !== null);
const explorer = mode === "testnet" ? "https://testnet.monadscan.com" : null;
const merchantAddresses = process.env.NEXT_PUBLIC_KANIS_MERCHANTS?.split(",") ?? [];
const names = Object.fromEntries(merchantProfiles.flatMap((profile, index) => {
  const merchant = merchantAddresses[index];
  return merchant && isAddress(merchant) ? [[merchant.toLowerCase(), profile.name]] : [];
}));
const loanKey = `kanis-wallet:${client.chain.id}`;

type Measurement = { hash: Hex; latencyMs: number; feeWei: string };
type LocalResult = { message?: string; measurements?: Measurement[]; parallel?: number; rules?: Rules };

type ChainSnapshot = {
  phase: Phase; joined: boolean; count: number; shards: number[]; shardBlocks: (number | null)[];
  minBuyers: number; ceiling: number; price: number; durationMs: number; auctionEnd: number;
  chainTime: number; observedAt: number; events: MarketEvent[]; merchants: Merchant[];
  points: { ms: number; price: number }[]; metrics: Metrics; balance: string | null;
  rebateClaimed: boolean; redeemed: boolean; cancelledOnChain: boolean; expiredOpen: boolean;
  finalized: boolean; deposit: bigint; redeemedOrRefunded: boolean;
  joinClosed: boolean;
};

const initial: ChainSnapshot = {
  phase: "loading", joined: false, count: 0, shards: Array(shardCount).fill(0), shardBlocks: Array(shardCount).fill(null),
  minBuyers: minimumBuyers, ceiling: ceilingTl, price: ceilingTl, durationMs: auctionMs, auctionEnd: 0,
  chainTime: 0, observedAt: 0, events: [], merchants: merchantProfiles.map((merchant) => ({ ...merchant, leading: false, price: null })),
  points: [{ ms: 0, price: ceilingTl }], metrics: emptyMetrics, balance: null, rebateClaimed: false,
  redeemed: false, cancelledOnChain: false, expiredOpen: false, finalized: false, deposit: 0n, redeemedOrRefunded: false,
  joinClosed: false,
};

function getAccount() {
  try {
    const stored = sessionStorage.getItem(loanKey);
    if (stored && /^0x[0-9a-f]{64}$/i.test(stored)) return privateKeyToAccount(stored as Hex);
  } catch { /* Session storage is optional in restricted browsers. */ }
  const key = generatePrivateKey();
  try { sessionStorage.setItem(loanKey, key); } catch { /* Keep the key in memory for this session. */ }
  return privateKeyToAccount(key);
}

function messageForError(cause: unknown) {
  if (cause instanceof Error && !("walk" in cause)) return cause.message;
  return "İşlem onaylanamadı. Ağ, bakiye ve fırsat durumunu kontrol et.";
}

function readLocalOperatorToken() {
  if (mode !== "local" || window.location.hostname !== "127.0.0.1") return null;
  const storageKey = "kanis-local-operator";
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get("operator");
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    const url = new URL(window.location.href);
    url.hash = "";
    history.replaceState(null, "", url);
    try { sessionStorage.setItem(storageKey, token); } catch { /* The current page can still operate. */ }
    return token;
  }
  try {
    const stored = sessionStorage.getItem(storageKey);
    return stored && /^[0-9a-f]{64}$/.test(stored) ? stored : null;
  } catch { return null; }
}

export function useLiveMarket(enabled: boolean) {
  const [account, setAccount] = useState<LocalAccount | null>(null);
  const [snapshot, setSnapshot] = useState(initial);
  const [clock, setClock] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [rules, setRules] = useState(defaultRules);
  const [voucher, setVoucher] = useState<string | null>(null);
  const [parallel, setParallel] = useState<number | null>(null);
  const [hasExternalWallet, setExternalWallet] = useState(false);
  const [operatorToken, setOperatorToken] = useState<string | null>(null);
  const measurements = useRef(new Map<Hex, Measurement>());
  const gate = useRef(false);
  const snapshotRef = useRef<Phase>("loading");

  useEffect(() => {
    if (enabled && configured) {
      setAccount(getAccount());
      setExternalWallet(Boolean((window as Window & { ethereum?: EIP1193Provider }).ethereum));
      setOperatorToken(readLocalOperatorToken());
    }
  }, [enabled]);

  useEffect(() => {
    if (snapshot.phase !== "auction") return;
    const timer = setInterval(() => setClock(Date.now()), 100);
    return () => clearInterval(timer);
  }, [snapshot.phase]);

  useEffect(() => {
    if (!enabled || !contractAddress || fromBlock === null || !dealId || !account) return;
    const market = contractAddress;
    let cursor = fromBlock;
    let stop = false;
    let next: ReturnType<typeof setTimeout>;
    let chainChecked = false;
    const history: DecodedEvent[] = [];
    const blockTimes = new Map<bigint, bigint>();
    let firstMeasurement: { block: bigint; at: number } | null = null;
    let blockMs: number | null = null;

    async function poll() {
      try {
        if (!chainChecked) {
          if (await client.getChainId() !== client.chain.id) throw new Error("RPC chain ID uyuşmuyor.");
          chainChecked = true;
        }
        const block = await client.getBlock({ blockTag: "latest" });
        if (mode === "local" && operatorToken && snapshotRef.current === "auction") {
          try {
            const response = await fetch("/api/operator", {
              method: "POST", headers: { "Content-Type": "application/json", "X-Kanis-Operator": operatorToken },
              body: '{"action":"journal"}',
            });
            if (response.ok) for (const item of (await response.json() as LocalResult).measurements ?? []) {
              measurements.current.set(item.hash, item);
            }
          } catch { /* Read-only chain data is still available. */ }
        }
        const observedAt = Date.now();
        if (!firstMeasurement) firstMeasurement = { block: block.number, at: Number(block.timestamp) };
        const intervalBlocks = block.number - firstMeasurement.block;
        if (intervalBlocks > 0n) {
          const elapsed = Number(block.timestamp) - firstMeasurement.at;
          if (elapsed > 0) blockMs = elapsed * 1000 / Number(intervalBlocks);
          if (intervalBlocks >= 64n) firstMeasurement = { block: block.number, at: Number(block.timestamp) };
        }
        const [deal, position, funds] = await Promise.all([
          client.readContract({ address: market, abi: marketAbi, functionName: "getDeal", args: [dealId], blockNumber: block.number }),
          client.readContract({ address: market, abi: marketAbi, functionName: "getPosition", args: [dealId, account!.address], blockNumber: block.number }),
          client.getBalance({ address: account!.address, blockNumber: block.number }),
        ]);
        blockTimes.set(block.number, block.timestamp);
        // Page catch-up within the public RPC's 100-block limit without blocking live polls indefinitely.
        for (let page = 0; page < 5 && cursor <= block.number; page++) {
          const maxLogBlock = cursor + 99n;
          const logEnd = block.number < maxLogBlock ? block.number : maxLogBlock;
          const logs = await client.getLogs({ address: market, fromBlock: cursor, toBlock: logEnd });
          const relevantLogs = logs.filter((log) => decodeMarketEvent(log, dealId, 0, names));
          const batch: DecodedEvent[] = [];
          for (const log of relevantLogs) {
            const at = await eventTime(log);
            const decoded = decodeMarketEvent(log, dealId, at, names);
            if (decoded) batch.push(decoded);
          }
          history.push(...batch);
          cursor = logEnd + 1n;
        }
        const shards = Array<number>(shardCount).fill(0);
        const shardBlocks = Array<number | null>(shardCount).fill(null);
        const lastBids = new Map<string, number>();
        const ceiling = Math.round(toTl(deal.maxUnitPrice));
        const points = [{ ms: 0, price: ceiling }];
        const auctionStart = (Number(deal.auctionEnd) - deal.auctionDuration) * 1000;
        for (const { event, shard, merchant } of history) {
          if (shard !== undefined) { shards[shard]++; shardBlocks[shard] = event.block ?? null; }
          if (merchant && event.price !== undefined) {
            lastBids.set(merchant, event.price);
            points.push({ ms: Math.max(0, event.at - auctionStart), price: event.price });
          }
        }
        const merchants = merchantProfiles.map((profile, index): Merchant => {
          const merchant = merchantAddresses[index]?.toLowerCase();
          return {
            ...profile, address: merchant,
            price: lastBids.get(merchant) ?? null, leading: merchant === deal.winningMerchant.toLowerCase(),
          };
        });
        for (const [merchant, price] of lastBids) {
          if (merchants.some((entry) => entry.address === merchant)) continue;
          merchants.push({ id: merchant, name: `${merchant.slice(0, 6)}…${merchant.slice(-4)}`,
            floor: 0, step: 0, price, address: merchant, leading: merchant === deal.winningMerchant.toLowerCase() });
        }
        const joinedCount = shards.reduce((a, b) => a + b, 0);
        const expiredOpen = deal.status === 0 && block.timestamp > deal.joinDeadline && joinedCount < deal.minBuyers && cursor > block.number;
        const expiredVoucher = deal.status === 2 && block.timestamp > deal.redeemDeadline && !position.redeemed;
        const phase = expiredOpen ? "cancelled" : expiredVoucher ? "defaulted"
          : (["open", "auction", "settled", "cancelled"] as const)[deal.status] ?? "loading";
        const measured = [...measurements.current.values()];
        if (stop) return;
        setReadError(null);
        snapshotRef.current = phase;
        setSnapshot({
          phase, count: deal.status === 0 || deal.lockedBuyers === 0 ? joinedCount : deal.lockedBuyers,
          minBuyers: deal.minBuyers, shards, shardBlocks, ceiling, deposit: deal.maxUnitPrice,
          joined: position.deposited > 0n && !position.cancelledRefundClaimed && !position.defaultClaimed,
          price: deal.winningMerchant === zeroAddress ? ceiling : Math.round(toTl(deal.winningPrice)),
          points, merchants, auctionEnd: Number(deal.auctionEnd) * 1000, durationMs: deal.auctionDuration * 1000,
          chainTime: Number(block.timestamp) * 1000, observedAt,
          events: history.slice(-150).reverse().map(({ event }) => ({
            ...event, latencyMs: event.hash ? measurements.current.get(event.hash as Hex)?.latencyMs ?? event.latencyMs : event.latencyMs,
          })),
          metrics: {
            blockMs, transactions: new Set(history.map(({ event }) => event.hash)).size, parallel: null,
            receiptMs: measured.length ? measured.reduce((sum, item) => sum + item.latencyMs, 0) / measured.length : null,
            averageFeeMon: measured.length
              ? Number(formatEther(measured.reduce((sum, item) => sum + BigInt(item.feeWei), 0n))) / measured.length : null,
            latestBlock: Number(block.number),
          },
          balance: Number(formatEther(funds)).toLocaleString("tr-TR", { maximumFractionDigits: 5 }),
          rebateClaimed: position.rebateClaimed, redeemed: position.redeemed,
          cancelledOnChain: deal.status === 3, expiredOpen, finalized: deal.status === 2,
          redeemedOrRefunded: position.redeemed || position.defaultClaimed || position.cancelledRefundClaimed,
          joinClosed: deal.status !== 0 || block.timestamp > deal.joinDeadline,
        });
        setClock(observedAt);
      } catch {
        if (!stop) setReadError("Zincir verisi okunamadı. RPC ve fırsat yapılandırması kontrol ediliyor.");
      } finally {
        if (!stop) next = setTimeout(poll, 950);
      }
    }

    async function eventTime(log: Log) {
      if (log.blockNumber === null) return 0;
      const cached = blockTimes.get(log.blockNumber);
      if (cached !== undefined) return Number(cached) * 1000;
      const block = await client.getBlock({ blockNumber: log.blockNumber });
      blockTimes.set(log.blockNumber, block.timestamp);
      if (blockTimes.size > 512) blockTimes.delete(blockTimes.keys().next().value!);
      return Number(block.timestamp) * 1000;
    }

    void poll();
    return () => { stop = true; clearTimeout(next); };
  }, [account, enabled, operatorToken]);

  async function perform(label: string, work: () => Promise<void>) {
    if (gate.current || !configured) return;
    gate.current = true;
    setPending(label); setError(null); setNotice(null);
    try { await work(); } catch (cause) { setError(messageForError(cause)); }
    finally { gate.current = false; setPending(null); }
  }

  async function localAction(action: string, data: Record<string, unknown> = {}) {
    if (!operatorToken) throw new Error("Terminalin yazdığı yerel operatör bağlantısını aç.");
    const response = await fetch("/api/operator", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Kanis-Operator": operatorToken },
      body: JSON.stringify({ action, ...data }),
    });
    const result = await response.json() as LocalResult;
    if (!response.ok) throw new Error(result.message ?? "Yerel operatör işlemi başarısız.");
    for (const item of result.measurements ?? []) measurements.current.set(item.hash, item);
    if (result.parallel !== undefined) setParallel(result.parallel);
    setNotice(result.message ?? "Zincir işlemi onaylandı.");
  }

  async function buyerWrite(action: "joinDeal" | "finalizeAuction" | "claimRebate" | "claimCancelledRefund" | "claimDefaultRefund" | "cancelExpiredDeal") {
    if (!account || !contractAddress) throw new Error("Cüzdan henüz hazır değil.");
    const result = await writeMarket(client, contractAddress, account, action, [dealId], action === "joinDeal" ? snapshot.deposit : undefined);
    measurements.current.set(result.hash, { hash: result.hash, latencyMs: result.latencyMs, feeWei: result.feeWei.toString() });
    setNotice("İşlem zincirde onaylandı.");
  }

  async function redeemWithWallet(payload: string) {
    if (!contractAddress) throw new Error("Kontrat yapılandırılmadı.");
    const provider = (window as Window & { ethereum?: EIP1193Provider }).ethereum;
    if (!provider) throw new Error("Kazanan esnafın testnet cüzdanını bağla.");
    const { buyer, nonce, signature } = parseVoucher(payload, { chainId: client.chain.id, contract: contractAddress, dealId });
    const wallet = createWalletClient({ chain: client.chain, transport: custom(provider) });
    const [merchant] = await wallet.requestAddresses();
    if (!merchant) throw new Error("Esnaf cüzdanı bağlanamadı.");
    if (await wallet.getChainId() !== client.chain.id) throw new Error("Esnaf cüzdanında Monad Testnet ağını seç.");
    const deal = await client.readContract({ address: contractAddress, abi: marketAbi, functionName: "getDeal", args: [dealId] });
    if (merchant.toLowerCase() !== deal.winningMerchant.toLowerCase()) throw new Error("Kuponu yalnızca kazanan esnaf tahsil edebilir.");
    const config = { account: merchant, address: contractAddress, abi: marketAbi, functionName: "redeemVoucher", args: [dealId, buyer, nonce, signature] } as const;
    const gas = (await client.estimateContractGas(config) * 110n + 99n) / 100n;
    const hash = await wallet.writeContract({ ...config, gas });
    const started = performance.now();
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (receipt.status !== "success") throw new Error("Kupon işlemi zincirde geri döndü.");
    measurements.current.set(hash, {
      hash, latencyMs: Math.round(performance.now() - started), feeWei: (gas * receipt.effectiveGasPrice).toString(),
    });
    setNotice("Kupon Monad Testnet üzerinde tahsil edildi.");
  }

  return {
    ...snapshot, mode, configured, pending, notice, error: error ?? readError ?? (!configured && enabled ? "Kontrat adresi, fırsat ve başlangıç bloğu yapılandırılmadı." : null),
    address: account?.address ?? null, contractAddress, dealId: configured ? dealId.toString() : null, explorer,
    voucher: snapshot.redeemedOrRefunded ? null : voucher, rules,
    canOperate: mode === "local" && configured && Boolean(operatorToken),
    canRedeem: mode === "local" ? Boolean(operatorToken) : hasExternalWallet,
    metrics: { ...snapshot.metrics, parallel: parallel ?? null },
    remainingMs: snapshot.phase === "auction"
      ? Math.max(0, Math.min(snapshot.durationMs, snapshot.auctionEnd - snapshot.chainTime - Math.max(0, clock - snapshot.observedAt)))
      : snapshot.phase === "open" ? snapshot.durationMs : 0,
    join: () => perform("Katılım onaylanıyor", async () => {
      if (mode === "local" && account) await localAction("fund", { buyer: account.address });
      await buyerWrite("joinDeal");
    }),
    stress: () => perform("50 alıcı katılıyor", () => localAction("stress")),
    start: () => perform("Pazarlık başlatılıyor", () => localAction("start", { rules })),
    finalize: () => perform("Pazarlık kapatılıyor", () => mode === "local" ? localAction("finalize") : buyerWrite("finalizeAuction")),
    claimRebate: () => perform("Fiyat farkı iade ediliyor", () => buyerWrite("claimRebate")),
    claimRefund: () => perform("Depozito iade ediliyor", async () => {
      if (snapshot.expiredOpen && !snapshot.cancelledOnChain) await buyerWrite("cancelExpiredDeal");
      await buyerWrite(snapshot.finalized ? "claimDefaultRefund" : "claimCancelledRefund");
    }),
    makeVoucher: () => perform("Kupon imzalanıyor", async () => {
      if (!account || !contractAddress || snapshot.phase !== "settled" || !snapshot.joined || snapshot.redeemed) return;
      setVoucher(await signVoucher(account, client.chain.id, contractAddress, dealId));
    }),
    redeem: (payload = voucher ?? "") => perform("Kupon tahsil ediliyor", () => mode === "local"
      ? localAction("redeem", { payload }) : redeemWithWallet(payload)),
    reset: async () => {},
    updateRules: setRules,
  };
}
