import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeDeployData, parseEventLogs, type Hex } from "viem";
import { marketAbi } from "../lib/market-abi";
import { monadTestnet } from "../lib/chain";
import {
  accountFromKey, assertChain, deploymentPath, loadKeys, root, rpcFor, saveJson, tl, txUrl, walletFor, writeCall,
} from "./_runtime";

type Artifact = { bytecode?: { object?: string } };

function loadBytecode(): Hex {
  const candidates = [
    join(root, "out", "KanisMarket.sol", "KanisMarket.json"),
    join(root, "out", "contracts", "KanisMarket.sol", "KanisMarket.json"),
  ];
  const path = candidates.find(existsSync);
  if (!path) throw new Error("Foundry artifact missing. Run npm run contract:build, then npm run abi.");
  const bytecode = (JSON.parse(readFileSync(path, "utf8")) as Artifact).bytecode?.object;
  if (!bytecode || bytecode === "0x") throw new Error(`Artifact has no deployable bytecode: ${path}`);
  return (bytecode.startsWith("0x") ? bytecode : `0x${bytecode}`) as Hex;
}

async function main() {
  const rpc = rpcFor("testnet");
  if (/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(rpc)) throw new Error("deploy.ts is testnet-only; use local-demo.ts for loopback Anvil.");
  const keys = loadKeys("KANIS_DEPLOYER_KEY", ".kanis/monad.key");
  if (keys.length !== 1) throw new Error("Provide exactly one deployer key via KANIS_DEPLOYER_KEY or KANIS_DEPLOYER_KEY_FILE.");
  const key = keys[0];
  const account = accountFromKey(key);
  const client = await assertChain("testnet", rpc);
  if ((await client.getChainId()) !== monadTestnet.id) throw new Error("Monad Testnet chain ID check failed.");
  const wallet = walletFor("testnet", key, rpc).client;
  const data = encodeDeployData({ abi: marketAbi, bytecode: loadBytecode() });
  const estimate = await client.estimateGas({ account, data });
  const gas = (estimate * 110n + 99n) / 100n;
  const started = performance.now();
  const contractTx = await wallet.sendTransaction({ chain: monadTestnet, data, gas });
  const receipt = await client.waitForTransactionReceipt({ hash: contractTx, timeout: 60_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`Deployment failed: ${contractTx}`);

  const maxTl = Number(process.env.KANIS_MAX_TL ?? "1000");
  const stepTl = Number(process.env.KANIS_STEP_TL ?? "20");
  const minBuyers = Number(process.env.KANIS_MIN_BUYERS ?? "20");
  const auctionSeconds = Number(process.env.KANIS_AUCTION_SECONDS ?? "20");
  const joinSeconds = Number(process.env.KANIS_JOIN_SECONDS ?? "3600");
  const redeemSeconds = Number(process.env.KANIS_REDEEM_SECONDS ?? "300");
  const deal = await writeCall(client, receipt.contractAddress, key, "createDeal", [
    tl(maxTl), tl(stepTl), minBuyers, auctionSeconds, joinSeconds, redeemSeconds,
  ]);
  const created = parseEventLogs({ abi: marketAbi, eventName: "DealCreated", logs: deal.receipt.logs, strict: true })
    .find((event) => event.address.toLowerCase() === receipt.contractAddress?.toLowerCase());
  if (!created) throw new Error(`DealCreated event missing: ${deal.hash}`);
  const deployment = {
    mode: "testnet" as const, chainId: monadTestnet.id, rpc, contract: receipt.contractAddress,
    dealId: created.args.dealId.toString(), creator: account.address, maxUnitPriceWei: tl(maxTl).toString(),
    minBidStepWei: tl(stepTl).toString(), minBuyers, auctionDuration: auctionSeconds,
    joinDuration: joinSeconds, redeemDuration: redeemSeconds, contractTx, dealTx: deal.hash,
    contractBlock: receipt.blockNumber.toString(), dealBlock: deal.blockNumber.toString(),
    createdAt: new Date().toISOString(), explorer: txUrl(contractTx),
  };
  const path = saveJson(deploymentPath(), deployment);
  const { rpc: _privateRpc, ...summary } = deployment;
  console.log(JSON.stringify({ ...summary, deploymentFile: path, deployLatencyMs: Math.round(performance.now() - started), contractTxUrl: txUrl(contractTx), dealTxUrl: txUrl(deal.hash) }, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
