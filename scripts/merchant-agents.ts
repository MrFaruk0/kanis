import { fromTl, toTl } from "../lib/chain";
import { marketAbi } from "../lib/market-abi";
import { merchantProfiles } from "../lib/market-types";
import { accountFromKey, argValue, assertChain, loadKeys, readDeal, readDeployment, saveJson, txUrl, writeCall, type Deployment, type Mode } from "./_runtime";

const profiles = merchantProfiles;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function publicError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = message.match(/Status: (\d{3})/)?.[1];
  return status ? `RPC HTTP ${status}` : message.split("\n")[0].replace(/0x[0-9a-fA-F]{64,}/g, "0x…").slice(0, 180);
}

export type MerchantBid = { agent: string; merchant: string; priceTl: number; hash?: string; blockNumber?: string; latencyMs?: number; error?: string };

export async function runMerchantAgents(options: { mode?: Mode; deployment?: Deployment; keys?: string[]; output?: string } = {}) {
  const mode = options.mode ?? "testnet";
  const deployment = options.deployment ?? readDeployment(mode);
  const client = await assertChain(mode, process.env.KANIS_RPC_URL ?? deployment.rpc);
  const keys = options.keys ?? loadKeys("KANIS_MERCHANT_KEYS", ".kanis/merchant.keys");
  if (keys.length < profiles.length) throw new Error(`Need ${profiles.length} merchant keys; found ${keys.length}.`);
  const dealId = BigInt(deployment.dealId);
  const initial = await readDeal(client, deployment.contract, dealId);
  if (initial.status !== 1) throw new Error(`Deal ${deployment.dealId} is not AUCTION (status ${initial.status}).`);
  const bids: MerchantBid[] = [];
  const stop = performance.now() + initial.auctionDuration * 1000 + 3000;
  await Promise.all(profiles.map(async (profile, index) => {
    const key = keys[index];
    const address = accountFromKey(key).address;
    const floor = fromTl(profile.floor);
    const step = fromTl(profile.step);
    while (performance.now() < stop) {
      await sleep(400 + Math.floor(Math.random() * 501));
      try {
        const check = await readDeal(client, deployment.contract, dealId);
        if (check.status !== 1 || Number(check.auctionEnd) * 1000 < Date.now() - 500) return;
        const latest = check.bidCount === 0 ? check.maxUnitPrice : check.winningPrice;
        const price = latest > floor + step ? latest - step : floor;
        if (check.winningMerchant.toLowerCase() === address.toLowerCase() || price >= latest || latest - price < check.minBidStep) continue;
        const bondEach = await client.readContract({ abi: marketAbi, address: deployment.contract, functionName: "bondFor", args: [price] });
        const bond = (bondEach as bigint) * BigInt(check.lockedBuyers);
        const result = await writeCall(client, deployment.contract, key, "bidLower", [dealId, price], bond);
        const bid = { agent: profile.id, merchant: profile.name, priceTl: Math.round(toTl(price)), hash: result.hash, blockNumber: result.blockNumber.toString(), latencyMs: result.latencyMs } satisfies MerchantBid;
        bids.push(bid);
        console.log(`${profile.name}: ${bid.priceTl} TL ${bid.hash} ${bid.latencyMs}ms`);
      } catch (error) {
        const message = publicError(error);
        if (/yetersiz/.test(message)) {
          try {
            const pending = await client.readContract({ abi: marketAbi, address: deployment.contract, functionName: "pendingWithdrawals", args: [address] });
            if (pending > 0n) await writeCall(client, deployment.contract, key, "withdrawPending", []);
          } catch { await sleep(1000); }
        } else if (/429/.test(message)) {
          await sleep(2000);
        } else if (!/WrongStatus|PriceNotLowerEnough|Unauthorized/.test(message)) {
          bids.push({ agent: profile.id, merchant: profile.name, priceTl: 0, error: message });
        }
      }
    }
  }));
  const report = { mode, contract: deployment.contract, dealId: deployment.dealId, bids, bidCount: bids.filter((bid) => bid.hash).length, explorer: mode === "testnet" ? bids.filter((bid) => bid.hash).map((bid) => txUrl(bid.hash!)) : [] };
  const output = options.output ?? `.kanis/merchant-agents-${Date.now()}.json`;
  saveJson(output, report);
  console.log(JSON.stringify({ ...report, output }, null, 2));
  return report;
}

if (process.argv[1]?.endsWith("merchant-agents.ts")) {
  void runMerchantAgents({ mode: (argValue("mode", "testnet") as Mode) }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
