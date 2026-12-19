import { randomBytes } from "node:crypto";
import { createPublicClient, createWalletClient, getContract, http, zeroAddress, type Address } from "viem";
import { marketAbi } from "./abi";
import { localChain, packVoucher, unpackVoucher, voucherData, type ChainConfig } from "./chain";
import { merchantProfiles, type Rules } from "./market";

export function localClients(rpc: string) {
  const url = new URL(rpc);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Yerel RPC 127.0.0.1 üzerinde olmalı.");
  }
  const transport = http(url.href, { timeout: 4_000, retryCount: 0 });
  const reader = createPublicClient({ chain: localChain, transport });
  const writer = createWalletClient({ chain: localChain, transport });
  return { reader, writer };
}

export function readRules(value: unknown): Rules {
  const rule = value as Partial<Rules> | null;
  if (!rule || typeof rule.active !== "boolean" || typeof rule.floor !== "number" || typeof rule.step !== "number" ||
      !Number.isInteger(rule.floor) || !Number.isInteger(rule.step) || rule.floor < 1 || rule.floor > 999 ||
      rule.step < 20 || rule.step > 999) throw new Error("Esnaf teklif aralığı geçersiz.");
  return { active: rule.active, floor: rule.floor, step: rule.step };
}

export async function operator(config: ChainConfig) {
  const { reader, writer } = localClients(config.rpc);
  if (config.mode !== "local" || await reader.getChainId() !== localChain.id) throw new Error("Yerel EVM ağı doğrulanamadı.");
  const accounts = await writer.getAddresses();
  if (accounts.length < 55 || !config.buyer || accounts[1].toLowerCase() !== config.buyer.toLowerCase()) throw new Error("Yerel hesaplar bulunamadı.");
  const [creator, buyer] = accounts;
  const market = getContract({ address: config.contract, abi: marketAbi, client: { public: reader, wallet: writer } });
  const id = BigInt(config.deal);
  const scale = BigInt(config.weiPerTl);
  const wait = async (hash: `0x${string}`) => {
    const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 12_000, pollingInterval: 200 });
    if (receipt.status !== "success") throw new Error("İşlem geri alındı.");
    return receipt;
  };

  async function placeBid(rules: Rules) {
    const pool = await market.read.getDeal([id]);
    if (pool.phase !== 1 || (await reader.getBlock()).timestamp >= pool.bidUntil) return;
    const leader = config.merchants.findIndex((address) => address.toLowerCase() === pool.merchant.toLowerCase());
    for (let offset = 1; offset <= merchantProfiles.length; offset++) {
      const index = (leader + offset) % merchantProfiles.length;
      if (index === leader) return;
      if (index === 1 && !rules.active) continue;
      const account = config.merchants[index];
      const terms = index === 1 ? rules : merchantProfiles[index];
      const floor = BigInt(terms.floor) * scale;
      const reduction = BigInt(terms.step) * scale;
      const next = pool.price - reduction;
      const price = next > floor ? next : floor;
      if (pool.price - price < pool.terms.decrement) continue;
      const bond = await market.read.bondPerBuyer([price]) * BigInt(pool.buyers);
      await wait(await market.write.bid([id, price], { account, value: bond }));
      return;
    }
  }

  async function stress() {
    const { terms, phase } = await market.read.getDeal([id]);
    if (phase !== 0) return 0;
    const available = accounts.slice(5);
    const byShard = new Map<number, Address>();
    for (const account of available) byShard.set(Number(BigInt(account) % 16n), account);
    const selected = new Set(byShard.values());
    const buyers = [...selected, ...available.filter((account) => !selected.has(account))].slice(0, 50);
    for (let index = 0; index < buyers.length; index += 10) {
      await Promise.all(buyers.slice(index, index + 10).map(async (account: Address) => {
        const [joined] = await market.read.positions([id, account]);
        if (!joined) await wait(await market.write.join([id], { account, value: terms.ceiling }));
      }));
    }
    return buyers.length;
  }

  async function issue() {
    const nonce = BigInt("0x" + randomBytes(16).toString("hex"));
    const signature = await writer.signTypedData({ account: buyer, ...voucherData(config, buyer, nonce) });
    return packVoucher(config, buyer, nonce, signature);
  }

  async function redeem(payload: string) {
    const data = unpackVoucher(config, payload);
    const { merchant } = await market.read.getDeal([id]);
    if (merchant === zeroAddress || !config.merchants.some((address) => address.toLowerCase() === merchant.toLowerCase())) throw new Error("Kazanan yerel esnaf bulunamadı.");
    return wait(await market.write.redeem([id, data.buyer, data.nonce, data.signature], { account: merchant }));
  }

  return {
    reader, market, id, wait, issue, redeem, stress, placeBid,
    join: async () => wait(await market.write.join([id], { account: buyer, value: (await market.read.getDeal([id])).terms.ceiling })),
    start: async () => wait(await market.write.start([id], { account: creator })),
    close: async () => wait(await market.write.close([id], { account: creator })),
    rebate: async () => wait(await market.write.rebate([id], { account: buyer })),
    refund: async () => wait(await market.write.refund([id], { account: buyer })),
  };
}
