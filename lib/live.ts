"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createPublicClient, createWalletClient, custom, formatEther, getContract, http,
  type Address, type EIP1193Provider, type Hash,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { marketAbi } from "./abi";
import { localChain, packVoucher, testnetChain, unpackVoucher, voucherData, type ChainConfig } from "./chain";
import {
  auctionDuration, ceiling, defaultRules, emptyMetrics, merchantProfiles, minimumBuyers, previewWeiPerTl,
  type Entry, type Market, type Offer, type Phase, type Point,
} from "./market";

type Sample = { hash: Hash; receiptMs: number; fee: number };
type Result = { error?: string; seeded?: number; voucher?: string; hash?: Hash; receiptMs?: number };
type Snapshot = Pick<Market, "phase" | "ceiling" | "price" | "count" | "minimum" | "duration" | "remaining" |
  "shards" | "offers" | "points" | "entries" | "joined" | "rebated" | "redeemed" | "refunded" | "balance"> & {
  blockMs: number | null;
  block: number | null;
  closingAt: number;
  merchant?: Address;
};

const initial: Snapshot = {
  phase: "loading", ceiling, price: ceiling, count: 0, minimum: minimumBuyers,
  duration: auctionDuration, remaining: auctionDuration, shards: Array<number>(16).fill(0),
  offers: merchantProfiles.map(({ name, initials }) => ({ name, initials, price: null, leading: false })),
  points: [{ elapsed: 0, price: ceiling }], entries: [],
  joined: false, rebated: false, redeemed: false, refunded: false, block: null, blockMs: null, closingAt: 0,
};

const titles = {
  AuctionStarted: "Canlı pazarlık başladı", AuctionClosed: "Pazarlık tamamlandı",
  BuyerJoined: "Alım havuzuna katılım", RebatePaid: "Fiyat farkı iade edildi",
  VoucherRedeemed: "Esnaf ödemesi tamamlandı", DepositRefunded: "Depozito iade edildi",
};

const walletProvider = () => (window as Window & { ethereum?: EIP1193Provider }).ethereum;
const same = (a?: Address, b?: Address) => a?.toLowerCase() === b?.toLowerCase();
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const errorText = (error: unknown) => (error instanceof Error ? error.message.split("\n", 1)[0] : "İşlem başarısız.").slice(0, 220);

export function useLive(config: ChainConfig | null, token: string): Market {
  const [buyer, setBuyer] = useState<ReturnType<typeof privateKeyToAccount>>();
  const [snapshot, setSnapshot] = useState(initial);
  const [rules, configure] = useState(defaultRules);
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [voucher, setVoucher] = useState("");
  const [seeded, setSeeded] = useState(0);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [now, setNow] = useState(0);
  const [injected, setInjected] = useState(false);
  const running = useRef(false);
  const address = config?.buyer ?? buyer?.address;
  const chain = config?.mode === "local" ? localChain : testnetChain;
  const explorer = config?.mode === "testnet" ? testnetChain.blockExplorers.default.url : undefined;
  const weiPerTl = config ? BigInt(config.weiPerTl) : previewWeiPerTl;
  const id = config ? BigInt(config.deal) : 0n;

  useEffect(() => {
    if (config?.mode === "testnet" && !buyer) setBuyer(privateKeyToAccount(generatePrivateKey()));
    if (config?.mode === "testnet") setInjected(Boolean(walletProvider()));
  }, [buyer, config]);

  const rpc = useMemo(() => config ? createPublicClient({
    chain, transport: http(config.rpc, { timeout: 8_000, retryCount: 1 }),
  }) : null, [chain, config]);

  const localCall = useCallback(async (action: string, data: Record<string, unknown> = {}): Promise<Result> => {
    const response = await fetch("/api/operator", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-kanis-operator": token },
      body: JSON.stringify({ action, ...data }),
    });
    const result = await response.json() as Result;
    if (!response.ok) throw new Error(result.error || "Yerel işlem başarısız.");
    return result;
  }, [token]);

  useEffect(() => {
    if (!rpc || !config || !address) return;
    const market = getContract({ client: rpc, abi: marketAbi, address: config.contract });
    const tl = (amount: bigint) => Number(amount) / Number(weiPerTl);
    let closed = false;
    let reading = false;
    let nextBlock = BigInt(config.fromBlock);
    const blocks = new Map<bigint, bigint>();
    const observed: { blockNumber: bigint; merchant: Address; price: bigint }[] = [];
    let entries: Entry[] = [];

    async function refresh() {
      if (closed || reading || !rpc || !config || !address) return;
      reading = true;
      try {
        const latest = await rpc.getBlock();
        const [pool, shards, position, balance, prior] = await Promise.all([
          market.read.getDeal([id]), market.read.getShards([id]),
          market.read.positions([id, address]), rpc.getBalance({ address }),
          latest.number > 8n ? rpc.getBlock({ blockNumber: latest.number - 8n }) : Promise.resolve(null),
        ]);
        if (nextBlock <= latest.number) {
          const end = nextBlock + 1999n < latest.number ? nextBlock + 1999n : latest.number;
          const logs = await rpc.getContractEvents({
            address: config.contract, abi: marketAbi, fromBlock: nextBlock, toBlock: end, strict: true,
          });
          for (const log of logs) {
            if (!("id" in log.args) || log.args.id !== id || !log.transactionHash || log.logIndex === null || log.blockNumber === null) continue;
            const base = { id: log.transactionHash + ":" + log.logIndex, block: Number(log.blockNumber), href: explorer ? explorer + "/tx/" + log.transactionHash : undefined };
            if (log.eventName === "BidPlaced") {
              observed.push({ blockNumber: log.blockNumber, ...log.args });
              const index = config.merchants.findIndex((merchant) => same(merchant, log.args.merchant));
              const title = merchantProfiles[index]?.name ?? log.args.merchant.slice(0, 8);
              entries.unshift({ ...base, kind: "bid", title, price: tl(log.args.price) });
            } else if (log.eventName in titles) {
              const name = log.eventName as keyof typeof titles;
              const kinds = { AuctionStarted: "start", AuctionClosed: "finish", BuyerJoined: "join",
                RebatePaid: "rebate", VoucherRedeemed: "redeem", DepositRefunded: "refund" } as const;
              const amount = "amount" in log.args ? log.args.amount : "price" in log.args ? log.args.price : undefined;
              entries.unshift({ ...base, kind: kinds[name], title: name === "AuctionClosed" && pool.phase === 3 ? "Pazarlık iptal edildi" : titles[name],
                price: amount === undefined ? undefined : tl(amount) });
            }
          }
          nextBlock = end + 1n;
        }
        const recent = observed.slice(-80);
        const uniqueBlocks = [...new Set(recent.map((log) => log.blockNumber))].filter((block) => !blocks.has(block));
        await Promise.all(uniqueBlocks.map(async (block) => {
          blocks.set(block, (await rpc.getBlock({ blockNumber: block })).timestamp);
        }));
        const startedAt = pool.bidUntil - BigInt(pool.terms.bidSeconds);
        const points: Point[] = [{ elapsed: 0, price: tl(pool.terms.ceiling) }];
        const names = new Map<Address, Offer>(config.merchants.map((merchant, index) => [
          merchant.toLowerCase() as Address,
          { name: merchantProfiles[index]?.name ?? merchant.slice(0, 8), initials: merchantProfiles[index]?.initials ?? "ES", price: null, leading: false },
        ]));
        for (const bid of recent) {
          const merchant = bid.merchant.toLowerCase() as Address;
          const price = tl(bid.price);
          const elapsed = Math.max(0, Number((blocks.get(bid.blockNumber) ?? startedAt) - startedAt) * 1000);
          points.push({ elapsed, price });
          const known = names.get(merchant);
          names.set(merchant, { name: known?.name ?? merchant.slice(0, 8), initials: known?.initials ?? "ES", price, leading: same(merchant, pool.merchant) });
        }
        const [joined, rebated, redeemed, refunded] = position;
        const clock = Math.max(Date.now(), Number(latest.timestamp) * 1000);
        const phase: Phase = pool.phase === 0 ? "open" : pool.phase === 1 ? "auction" : pool.phase === 3 ? "cancelled"
          : clock > Number(pool.deliverUntil) * 1000 && !redeemed ? "defaulted" : "settled";
        if (!closed) {
          setNow(clock);
          setSnapshot({
            phase, joined, rebated, redeemed, refunded, ceiling: tl(pool.terms.ceiling), price: tl(pool.price),
            count: shards.reduce((sum, count) => sum + count, 0), minimum: pool.terms.minimumBuyers,
            duration: pool.terms.bidSeconds * 1000, remaining: Math.max(0, Number(pool.bidUntil) * 1000 - clock),
            shards: [...shards], points, offers: names.size ? [...names.values()] : initial.offers, entries: [...entries],
            balance: Number(formatEther(balance)).toLocaleString("tr-TR", { maximumFractionDigits: 4 }),
            block: Number(latest.number), blockMs: prior ? Number(latest.timestamp - prior.timestamp) * 1000 / 8 : null,
            closingAt: Number(pool.joinUntil) * 1000, merchant: pool.merchant,
          });
          setReadError("");
        }
      } catch (cause) {
        if (!closed) setReadError(errorText(cause));
      } finally {
        reading = false;
      }
    }

    void refresh();
    const timer = window.setInterval(() => void refresh(), 900);
    return () => { closed = true; window.clearInterval(timer); };
  }, [address, config, explorer, id, rpc, weiPerTl]);

  const bidsOpen = snapshot.phase === "auction" && snapshot.remaining > 0;
  useEffect(() => {
    if (!token || !bidsOpen || pending) return;
    const timer = window.setInterval(() => void localCall("bid", { rules }).catch(() => {}), 760);
    return () => window.clearInterval(timer);
  }, [token, bidsOpen, rules, pending, localCall]);

  function run(label: string, operation: () => Promise<Result>) {
    if (running.current || !rpc) return;
    running.current = true;
    setPending(label);
    setMessage("");
    setError("");
    void operation().then(async (result) => {
      if (result.voucher) setVoucher(result.voucher);
      if (result.seeded !== undefined) setSeeded(result.seeded);
      if (result.hash) {
        const receipt = await rpc.getTransactionReceipt({ hash: result.hash });
        const tx = config?.mode === "testnet" ? await rpc.getTransaction({ hash: result.hash }) : null;
        const fee = Number(formatEther((tx?.gas ?? receipt.gasUsed) * receipt.effectiveGasPrice));
        const sample = { hash: result.hash, receiptMs: result.receiptMs ?? 0, fee };
        setSamples((current) => [...current, sample]);
      }
      setMessage("İşlem tamamlandı.");
    }).catch((cause: unknown) => setError(errorText(cause))).finally(() => {
      running.current = false;
      setPending("");
    });
  }

  async function testnetWrite(action: "join" | "rebate" | "refund" | "close" | "redeem" | "issue", payload = ""): Promise<Result> {
    if (!config || !rpc || !buyer) throw new Error("Alıcı cüzdanı hazırlanıyor.");
    if (await rpc.getChainId() !== testnetChain.id) throw new Error("RPC Monad Testnet üzerinde değil.");
    if (action === "issue") {
      const nonce = BigInt("0x" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join(""));
      return { voucher: packVoucher(config, buyer.address, nonce, await buyer.signTypedData(voucherData(config, buyer.address, nonce))) };
    }
    const started = performance.now();
    const spec = { abi: marketAbi, address: config.contract } as const;
    let hash: Hash;
    if (action === "redeem") {
      const provider = walletProvider();
      if (!provider) throw new Error("Kazanan esnafın tarayıcı cüzdanı gerekli.");
      const wallet = createWalletClient({ chain: testnetChain, transport: custom(provider) });
      const [account] = await wallet.requestAddresses();
      if (!same(account, snapshot.merchant)) throw new Error("Bağlı cüzdan kazanan esnafa ait değil.");
      const data = unpackVoucher(config, payload);
      hash = await wallet.writeContract({ ...spec, functionName: "redeem", args: [id, data.buyer, data.nonce, data.signature], account });
    } else {
      const wallet = createWalletClient({ chain: testnetChain, transport: http(config.rpc), account: buyer });
      if (action === "join") {
        const { terms } = await rpc.readContract({ ...spec, functionName: "getDeal", args: [id] });
        hash = await wallet.writeContract({ ...spec, functionName: "join", args: [id], value: terms.ceiling });
      } else {
        hash = await wallet.writeContract({ ...spec, functionName: action, args: [id] });
      }
    }
    const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 40_000, pollingInterval: 500 });
    if (receipt.status !== "success") throw new Error("Zincir işlemi geri alındı.");
    return { hash, receiptMs: Math.round(performance.now() - started) };
  }

  const liveAction = (action: Parameters<typeof testnetWrite>[0], label: string, payload?: string) =>
    run(label, () => token ? localCall(action, { payload }) : testnetWrite(action, payload));

  return {
    ...snapshot, mode: config?.mode ?? "testnet", address, contract: config?.contract, explorer, weiPerTl,
    entries: snapshot.entries.map((entry) => ({
      ...entry, receiptMs: samples.find((sample) => entry.id.startsWith(sample.hash + ":"))?.receiptMs,
    })),
    pending, message, error: error || readError, voucher, rules,
    canJoin: Boolean(address && snapshot.phase === "open" && !snapshot.joined && now <= snapshot.closingAt),
    canOperate: Boolean(token), canRedeem: Boolean(token || injected),
    metrics: {
      ...emptyMetrics, seeded, blockMs: snapshot.blockMs, latestBlock: snapshot.block,
      transactions: new Set(snapshot.entries.map(({ id: entry }) => entry.split(":")[0])).size,
      receiptMs: average(samples.map((sample) => sample.receiptMs)),
      networkFee: average(samples.map((sample) => sample.fee)),
    },
    configure,
    join: () => liveAction("join", "Depozito kilitleniyor"),
    stress: () => run("50 alıcı katılıyor", () => localCall("stress")),
    start: () => run("Pazarlık açılıyor", () => localCall("start", { rules })),
    close: () => liveAction("close", "Pazarlık kapanıyor"),
    rebate: () => liveAction("rebate", "Fiyat farkı alınıyor"),
    issue: () => liveAction("issue", "Kupon imzalanıyor"),
    redeem: (payload) => liveAction("redeem", "Kupon tahsil ediliyor", payload),
    refund: () => liveAction("refund", "Depozito iade ediliyor"),
    reset: () => {},
  };
}
