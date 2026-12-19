import { timingSafeEqual } from "node:crypto";
import { createTestClient, http, isAddress, parseEther, zeroAddress, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { fromTl, localChain, makeClient, writeMarket } from "@/lib/chain";
import { marketAbi } from "@/lib/market-abi";
import { merchantProfiles, type Rules } from "@/lib/market-types";
import { parseVoucher } from "@/lib/voucher";

export const runtime = "nodejs";

const client = makeClient("local");
const test = createTestClient({ chain: localChain, mode: "anvil", transport: http() });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Measurement = Awaited<ReturnType<typeof writeMarket>>;
const strip = ({ hash, latencyMs, feeWei }: Measurement) => ({ hash, latencyMs, feeWei: feeWei.toString() });
type Context = ReturnType<typeof operatorContext>;

let busy = false;
let auctionJob: Promise<void> | null = null;
const stressAccounts = Array.from({ length: 50 }, () => privateKeyToAccount(generatePrivateKey()));
const journal = new Map<string, ReturnType<typeof strip>>();
const funded = new Set<string>();

function parseKey(key: string) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("Yerel operatör cüzdanı yapılandırılmalı.");
  return privateKeyToAccount(key as `0x${string}`);
}

function operatorContext() {
  const address = process.env.NEXT_PUBLIC_KANIS_CONTRACT;
  const id = process.env.NEXT_PUBLIC_KANIS_DEAL_ID;
  if (!address || !isAddress(address) || !id || !/^[1-9]\d{0,18}$/.test(id)) throw new Error("Yerel fırsat yapılandırılmalı.");
  const creator = parseKey(process.env.KANIS_LOCAL_CREATOR_KEY ?? "");
  const merchants = (process.env.KANIS_LOCAL_MERCHANT_KEYS ?? "").split(",").map(parseKey);
  if (merchants.length !== 3 || new Set([creator, ...merchants].map((account) => account.address)).size !== 4) {
    throw new Error("Dört ayrı yerel operatör cüzdanı gerekir.");
  }
  return { address, id: BigInt(id), creator, merchants };
}

function readDeal({ address, id }: Context) {
  return client.readContract({ address, abi: marketAbi, functionName: "getDeal", args: [id] });
}

async function finalize({ address, id, creator }: Context) {
  return strip(await writeMarket(client, address, creator, "finalizeAuction", [id]));
}

async function runAuction(context: Context, rules: Rules) {
  const { address, id, merchants } = context;
  let previous = -1;
  while (true) {
    const deal = await readDeal(context);
    if (deal.status !== 1) return;
    const block = await client.getBlock();
    if (block.timestamp > deal.auctionEnd) {
      const receipt = await finalize(context);
      journal.set(receipt.hash, receipt);
      return;
    }
    const best = deal.bidCount ? deal.winningPrice : deal.maxUnitPrice;
    for (let offset = 1; offset <= merchants.length; offset++) {
      const index = (previous + offset) % merchants.length;
      const merchant = merchants[index];
      const profile = index === 1 ? rules : { ...merchantProfiles[index], active: true };
      if (!profile.active || merchant.address === deal.winningMerchant) continue;
      const step = fromTl(profile.step);
      const floor = fromTl(profile.floor);
      const price = best > floor + step ? best - step : floor;
      if (price >= best || best - price < deal.minBidStep || deal.auctionEnd <= block.timestamp) continue;
      const unitBond = await client.readContract({ address, abi: marketAbi, functionName: "bondFor", args: [price] });
      const bid = strip(await writeMarket(client, address, merchant, "bidLower", [id, price], unitBond * BigInt(deal.lockedBuyers)));
      journal.set(bid.hash, bid);
      previous = index;
      break;
    }
    await pause(500);
  }
}

function validatedRules(value: unknown): Rules {
  if (!value || typeof value !== "object") throw new Error("Ajan kuralı geçersiz.");
  const { floor, step, active } = value as Partial<Rules>;
  if (typeof floor !== "number" || !Number.isInteger(floor) || floor < 1 || floor >= 1000
    || typeof step !== "number" || !Number.isInteger(step) || step < 20 || step >= 1000
    || typeof active !== "boolean") throw new Error("Taban fiyat 1–999 TL, adım 20–999 TL olmalı.");
  return { floor, step, active };
}

async function limitedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("İstek gövdesi eksik.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2048) {
      await reader.cancel();
      throw new Error("İstek çok uzun.");
    }
    body += decoder.decode(value, { stream: true });
  }
  const data: unknown = JSON.parse(body + decoder.decode());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("İstek geçersiz.");
  return data as Record<string, unknown>;
}

async function stress(context: Context) {
  const { address, id } = context;
  const deal = await readDeal(context);
  if (deal.status !== 0) throw new Error("Havuz katılıma kapalı.");
  const existing = await Promise.all(stressAccounts.map((account) => client.readContract({
    address, abi: marketAbi, functionName: "getPosition", args: [id, account.address],
  })));
  const unused = stressAccounts.filter((_, index) => existing[index].deposited === 0n);
  await Promise.all(unused.map((account) => test.setBalance({ address: account.address, value: parseEther("1") })));
  const results = await Promise.allSettled(unused.map((account) => writeMarket(client, address, account, "joinDeal", [id], deal.maxUnitPrice)));
  const measurements = results.flatMap((result) => result.status === "fulfilled" ? [strip(result.value)] : []);
  for (const item of measurements) journal.set(item.hash, item);
  const joined = 50 - unused.length + measurements.length;
  return { parallel: joined, measurements, message: `${joined}/50 yerel katılım onaylandı.` };
}

function isLocal(request: Request) {
  if (process.env.KANIS_LOCAL_OPERATOR !== "1" || process.env.NEXT_PUBLIC_KANIS_MODE !== "local" || process.env.VERCEL) return false;
  const origin = process.env.KANIS_LOCAL_ORIGIN ?? "http://127.0.0.1:3000";
  const expected = process.env.KANIS_LOCAL_OPERATOR_TOKEN ?? "";
  const supplied = request.headers.get("x-kanis-operator") ?? "";
  return /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)
    && request.headers.get("host") === new URL(origin).host && request.headers.get("origin") === origin
    && request.headers.get("sec-fetch-site") === "same-origin"
    && /^[0-9a-f]{64}$/.test(expected) && /^[0-9a-f]{64}$/.test(supplied)
    && timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}

export async function POST(request: Request) {
  if (!isLocal(request)) return Response.json({ message: "Operatör erişimi kapalı." }, { status: 404 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ message: "JSON istek gerekli." }, { status: 415 });
  }
  let data: Record<string, unknown>;
  try { data = await limitedBody(request); }
  catch { return Response.json({ message: "Geçersiz istek gövdesi." }, { status: 400 }); }
  if (data.action === "journal") return Response.json({ measurements: [...journal.values()] });
  if (busy) return Response.json({ message: "Bir operatör işlemi sürüyor." }, { status: 409 });
  busy = true;
  try {
    if (await client.getChainId() !== localChain.id) throw new Error("Yerel Anvil zinciri bulunamadı.");
    const context = operatorContext();
    switch (data.action) {
      case "fund": {
        const buyer = data.buyer;
        if (typeof buyer !== "string" || !isAddress(buyer) || buyer === zeroAddress) throw new Error("Geçersiz alıcı adresi.");
        const key = buyer.toLowerCase();
        if (!funded.has(key)) {
          if (funded.size >= 100) throw new Error("Yerel fonlama kotası doldu.");
          const balance = await client.getBalance({ address: buyer });
          if (balance < parseEther("0.03")) await test.setBalance({ address: buyer, value: parseEther("0.03") });
          funded.add(key);
        }
        return Response.json({});
      }
      case "stress":
        return Response.json(await stress(context));
      case "start": {
        const rules = validatedRules(data.rules);
        if (auctionJob) throw new Error("Ajanlar zaten çalışıyor.");
        const receipt = strip(await writeMarket(client, context.address, context.creator, "startAuction", [context.id]));
        auctionJob = runAuction(context, rules).catch(() => {
          console.error("Yerel pazarlık ajanı durdu. Süre dolunca fırsat uygulamadan kapatılabilir.");
        }).finally(() => { auctionJob = null; });
        return Response.json({ measurements: [receipt], message: "Yerel ajanlar pazarlığa başladı." });
      }
      case "finalize":
        return Response.json({ measurements: [await finalize(context)] });
      case "redeem": {
        if (typeof data.payload !== "string") throw new Error("Kupon metni gerekli.");
        const { buyer, nonce, signature } = parseVoucher(data.payload, {
          chainId: localChain.id, contract: context.address, dealId: context.id,
        });
        const deal = await readDeal(context);
        const winner = context.merchants.find((account) => account.address === deal.winningMerchant);
        if (!winner) throw new Error("Kazanan cüzdan yerel operatörde yok.");
        const receipt = strip(await writeMarket(client, context.address, winner, "redeemVoucher", [context.id, buyer as Address, nonce, signature]));
        return Response.json({ measurements: [receipt], message: "Kupon yerel zincirde tahsil edildi." });
      }
      default:
        return Response.json({ message: "Bilinmeyen operatör işlemi." }, { status: 400 });
    }
  } catch (error) {
    const message = error instanceof Error && !("walk" in error) ? error.message : "Yerel zincir işlemi onaylanamadı.";
    return Response.json({ message }, { status: 422 });
  } finally { busy = false; }
}
