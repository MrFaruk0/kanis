import { writeFileSync } from "node:fs";
import { parseEther } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { marketAbi } from "../lib/market-abi";
import { makeVoucher, parseVoucher } from "../lib/voucher";
import { accountFromKey, argValue, assertChain, loadKeys, readDeal, readDeployment, saveJson, txUrl, walletFor, writeCall, type Mode } from "./_runtime";
import { runMerchantAgents } from "./merchant-agents";
import { runParallelJoin } from "./parallel-join";

function ensureKeys(envName: string, path: string, count: number) {
  const existing = loadKeys(envName, path);
  if (existing.length === count) return existing;
  if (existing.length > 0) throw new Error(`${envName} must contain exactly ${count} keys.`);
  const generated = Array.from({ length: count }, () => generatePrivateKey());
  writeFileSync(path, `${generated.join("\n")}\n`, { encoding: "utf8", flag: "wx" });
  return generated;
}

async function fund(client: Awaited<ReturnType<typeof assertChain>>, funderKey: string, keys: string[], amount: bigint) {
  const wallet = walletFor("testnet", funderKey, process.env.KANIS_RPC_URL ?? readDeployment().rpc).client;
  for (const key of keys) {
    const address = accountFromKey(key).address;
    const balance = await client.getBalance({ address });
    if (balance >= amount) continue;
    const hash = await wallet.sendTransaction({ chain: client.chain, to: address, value: amount - balance });
    if ((await client.waitForTransactionReceipt({ hash })).status !== "success") throw new Error(`Merchant funding reverted: ${hash}`);
  }
}

async function main() {
  const mode = (argValue("mode", "testnet") as Mode);
  if (mode !== "testnet") throw new Error("prove.ts is the live proof runner; use local-demo.ts for Anvil.");
  const deployment = readDeployment(mode);
  const client = await assertChain(mode, process.env.KANIS_RPC_URL ?? deployment.rpc);
  const funderKeys = loadKeys("KANIS_DEPLOYER_KEY", ".kanis/monad.key");
  if (funderKeys.length !== 1) throw new Error("Proof funding requires exactly one deployer key.");
  const buyerKeys = ensureKeys("KANIS_BUYER_KEYS", ".kanis/buyers.keys", 50);
  const merchantKeys = ensureKeys("KANIS_MERCHANT_KEYS", ".kanis/merchant.keys", 3);
  const dealId = BigInt(deployment.dealId);
  const open = await readDeal(client, deployment.contract, dealId);
  const bondEach = await client.readContract({ abi: marketAbi, address: deployment.contract, functionName: "bondFor", args: [open.maxUnitPrice] });
  await fund(client, funderKeys[0], merchantKeys, bondEach * 50n + parseEther("0.06"));
  const joins = await runParallelJoin({ mode, deployment, keys: buyerKeys, fund: true });
  const start = await writeCall(client, deployment.contract, funderKeys[0], "startAuction", [dealId]);
  const merchants = await runMerchantAgents({ mode, deployment, keys: merchantKeys });
  const afterAuction = await readDeal(client, deployment.contract, dealId);
  for (let attempt = 0; (await client.getBlock()).timestamp <= afterAuction.auctionEnd && attempt < 45; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const finalize = await writeCall(client, deployment.contract, funderKeys[0], "finalizeAuction", [dealId]);
  const settled = await readDeal(client, deployment.contract, dealId);
  if (settled.status !== 2) throw new Error(`Auction failed to settle (status ${settled.status}).`);
  const winnerIndex = merchantKeys.findIndex((key) => accountFromKey(key).address.toLowerCase() === settled.winningMerchant.toLowerCase());
  if (winnerIndex < 0) throw new Error("Winner is not one of the configured merchant keys.");
  const voucher = await makeVoucher(accountFromKey(buyerKeys[0]), deployment.chainId, deployment.contract, dealId);
  const parsed = parseVoucher(voucher, { chainId: deployment.chainId, contract: deployment.contract, dealId });
  const redeem = await writeCall(client, deployment.contract, merchantKeys[winnerIndex], "redeemVoucher", [dealId, parsed.buyer, parsed.nonce, parsed.signature]);
  const rebate = await writeCall(client, deployment.contract, buyerKeys[1], "claimRebate", [dealId]);
  const report = {
    mode, chainId: deployment.chainId, contract: deployment.contract, dealId: deployment.dealId,
    auctionSeconds: settled.auctionDuration, joins: joins.report.succeeded, submittedTogether: joins.report.submittedTogether,
    bids: merchants.bidCount, startTx: start.hash, finalizeTx: finalize.hash, startBlock: start.blockNumber.toString(),
    finalizeBlock: finalize.blockNumber.toString(), winningMerchant: settled.winningMerchant, winningPriceWei: settled.winningPrice.toString(),
    redeemTx: redeem.hash, redeemLatencyMs: redeem.latencyMs, rebateTx: rebate.hash, rebateLatencyMs: rebate.latencyMs,
    txUrls: [txUrl(start.hash), txUrl(finalize.hash), txUrl(redeem.hash), txUrl(rebate.hash)],
    merchants: merchantKeys.map((key) => accountFromKey(key).address),
  };
  const output = `.kanis/proof-${Date.now()}.json`;
  saveJson(output, report);
  console.log(JSON.stringify({ ...report, output }, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
