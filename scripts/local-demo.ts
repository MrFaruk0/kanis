import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { encodeDeployData, parseEther, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { marketAbi } from "../lib/market-abi";
import { makeVoucher, parseVoucher } from "../lib/voucher";
import { localChain, makeClient, fromTl, weiPerTl } from "../lib/chain";
import { accountFromKey, assertChain, hasArg, readDeal, root, saveJson, walletFor, writeCall, type Deployment } from "./_runtime";
import { runParallelJoin } from "./parallel-join";
import { runMerchantAgents } from "./merchant-agents";

const rpc = "http://127.0.0.1:8545";
const vendoredAnvil = join(root, ".kanis", "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
const anvilBinary = process.env.ANVIL_BIN ?? (existsSync(vendoredAnvil) ? vendoredAnvil : "anvil");
const nextPort = Number(process.env.KANIS_LOCAL_PORT ?? "3000");
const automated = hasArg("prove");

async function requireFreePort(port: number) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid loopback port.");
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${port} is already in use.`)));
    server.listen(port, "127.0.0.1", () => server.close((error) => error ? reject(error) : resolve()));
  });
}

function stop(child?: ChildProcess) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    child.kill();
  }
}

async function waitForRpc() {
  const client = makeClient("local", rpc);
  for (let attempt = 0; attempt < 50; attempt++) {
    try { if (await client.getChainId() === localChain.id) return; } catch { /* process is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Anvil did not become ready on 127.0.0.1:8545.");
}

function loadBytecode(): Hex {
  const path = join(root, "out", "KanisMarket.sol", "KanisMarket.json");
  if (!existsSync(path)) throw new Error("Foundry artifact missing; run npm run contract:build first.");
  const bytecode = (JSON.parse(readFileSync(path, "utf8")) as { bytecode: { object: string } }).bytecode.object;
  return (bytecode.startsWith("0x") ? bytecode : `0x${bytecode}`) as Hex;
}

async function setBalance(client: Awaited<ReturnType<typeof assertChain>>, address: Address) {
  await client.request({ method: "anvil_setBalance", params: [address, toHex(parseEther("1000"))] } as never);
}

async function startNext(env: Record<string, string>): Promise<ChildProcess> {
  const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "dev", "--hostname", "127.0.0.1", "--port", String(nextPort)], {
    cwd: root, env: { ...process.env, ...env }, stdio: "ignore", windowsHide: true,
  });
  let launchError: Error | undefined;
  child.once("error", (error) => { launchError = error; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (launchError || child.exitCode !== null) break;
    try { const response = await fetch(`http://127.0.0.1:${nextPort}`); if (response.ok) return child; } catch { /* Next is still compiling */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  stop(child);
  throw new Error(`Next runner did not become ready on 127.0.0.1:${nextPort}.`);
}

async function main() {
  await requireFreePort(8545);
  if (!automated) await requireFreePort(nextPort);
  const anvil = spawn(anvilBinary, ["--host", "127.0.0.1", "--port", "8545", "--accounts", "1", "--block-time", "1"], { cwd: root, stdio: "ignore", windowsHide: true });
  let next: ChildProcess | undefined;
  try {
    await Promise.race([waitForRpc(), new Promise<never>((_, reject) => {
      anvil.once("error", () => reject(new Error("Anvil could not start. Check PATH or ANVIL_BIN.")));
      anvil.once("exit", (code) => reject(new Error(`Anvil stopped early (${code}).`)));
    })]);
    const client = await assertChain("local", rpc);
    const creatorKey = generatePrivateKey();
    const buyerKeys = Array.from({ length: 50 }, () => generatePrivateKey());
    const merchantKeys = Array.from({ length: 3 }, () => generatePrivateKey());
    for (const key of [creatorKey, ...buyerKeys, ...merchantKeys]) await setBalance(client, accountFromKey(key).address);
    const creator = accountFromKey(creatorKey);
    const wallet = walletFor("local", creatorKey, rpc).client;
    const data = encodeDeployData({ abi: marketAbi, bytecode: loadBytecode() });
    const gasEstimate = await client.estimateGas({ account: creator, data });
    const contractTx = await wallet.sendTransaction({ chain: localChain, data, gas: (gasEstimate * 110n + 99n) / 100n });
    const receipt = await client.waitForTransactionReceipt({ hash: contractTx });
    if (!receipt.contractAddress) throw new Error("Local deployment produced no contract address.");
    const dealTx = await writeCall(client, receipt.contractAddress, creatorKey, "createDeal", [fromTl(1000), fromTl(20), 20, 20, 3600, 300]);
    const dealCount = await client.readContract({ abi: marketAbi, address: receipt.contractAddress, functionName: "dealCount" }) as bigint;
    const deployment: Deployment = { mode: "local", chainId: 31337, rpc, contract: receipt.contractAddress, dealId: dealCount.toString(), creator: creator.address, maxUnitPriceWei: fromTl(1000).toString(), minBidStepWei: fromTl(20).toString(), minBuyers: 20, auctionDuration: 20, joinDuration: 3600, redeemDuration: 300, contractTx, dealTx: dealTx.hash, createdAt: new Date().toISOString() };
    saveJson(".kanis/local-deployment.json", deployment);
    if (!automated) {
      const operatorToken = randomBytes(32).toString("hex");
      next = await startNext({
        KANIS_LOCAL_OPERATOR: "1",
        KANIS_LOCAL_OPERATOR_TOKEN: operatorToken,
        KANIS_LOCAL_CREATOR_KEY: creatorKey,
        KANIS_LOCAL_MERCHANT_KEYS: merchantKeys.join(","),
        KANIS_LOCAL_ORIGIN: `http://127.0.0.1:${nextPort}`,
        NEXT_PUBLIC_KANIS_MODE: "local",
        NEXT_PUBLIC_KANIS_RPC: rpc,
        NEXT_PUBLIC_KANIS_CONTRACT: receipt.contractAddress,
        NEXT_PUBLIC_KANIS_DEAL_ID: dealCount.toString(),
        NEXT_PUBLIC_KANIS_FROM_BLOCK: receipt.blockNumber.toString(),
        NEXT_PUBLIC_KANIS_WEI_PER_TL: weiPerTl.toString(),
        NEXT_PUBLIC_KANIS_MERCHANTS: merchantKeys.map((key) => accountFromKey(key).address).join(","),
      });
      const publicConfig = { mode: "local", runner: `http://127.0.0.1:${nextPort}`, contract: receipt.contractAddress, dealId: dealCount.toString(), creator: creator.address, merchants: merchantKeys.map((key) => accountFromKey(key).address) };
      console.log(JSON.stringify({ ...publicConfig, operatorUrl: `http://127.0.0.1:${nextPort}/#operator=${operatorToken}` }, null, 2));
      await new Promise<void>((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
      return;
    }
    const joins = await runParallelJoin({ mode: "local", deployment, keys: buyerKeys });
    await writeCall(client, receipt.contractAddress, creatorKey, "startAuction", [dealCount]);
    const merchantReport = await runMerchantAgents({ mode: "local", deployment, keys: merchantKeys });
    await client.request({ method: "evm_increaseTime", params: [30] } as never);
    await client.request({ method: "evm_mine", params: [] } as never);
    await writeCall(client, receipt.contractAddress, creatorKey, "finalizeAuction", [dealCount]);
    const settled = await readDeal(client, receipt.contractAddress, dealCount);
    if (settled.status !== 2 || settled.winningMerchant === "0x0000000000000000000000000000000000000000") throw new Error("Local auction did not settle with a winner.");
    const winnerIndex = merchantKeys.findIndex((key) => accountFromKey(key).address.toLowerCase() === settled.winningMerchant.toLowerCase());
    if (winnerIndex < 0) throw new Error("Winning merchant key was not part of the local runner.");
    const voucher = await makeVoucher(accountFromKey(buyerKeys[0]), 31337, receipt.contractAddress, dealCount);
    const parsed = parseVoucher(voucher, { chainId: 31337, contract: receipt.contractAddress, dealId: dealCount });
    const redeem = await writeCall(client, receipt.contractAddress, merchantKeys[winnerIndex], "redeemVoucher", [dealCount, parsed.buyer, parsed.nonce, parsed.signature]);
    const rebate = await writeCall(client, receipt.contractAddress, buyerKeys[1], "claimRebate", [dealCount]);
    const result = { mode: "local", contract: receipt.contractAddress, dealId: dealCount.toString(), joins: joins.report.succeeded, bids: merchantReport.bidCount, winningMerchant: settled.winningMerchant, winningPriceWei: settled.winningPrice.toString(), redeemedBuyer: parsed.buyer, redeemTx: redeem.hash, rebateTx: rebate.hash };
    saveJson(".kanis/local-proof.json", result);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    stop(next);
    stop(anvil);
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
