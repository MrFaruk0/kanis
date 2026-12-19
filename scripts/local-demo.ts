import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { getAddress, type Hex } from "viem";
import { marketAbi } from "../lib/abi";
import { localChain, type ChainConfig } from "../lib/chain";
import { localClients, operator } from "../lib/local-operator";
import { defaultRules, previewWeiPerTl } from "../lib/market";

const rpcPort = validPort(process.env.KANIS_RPC_PORT ?? "8545");
const webPort = validPort(process.env.KANIS_WEB_PORT ?? "3000");
const rpc = "http://127.0.0.1:" + rpcPort;
const children: ChildProcess[] = [];

function validPort(raw: string) {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Geçersiz demo portu.");
  return port;
}

function stop() {
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
}

async function main() {
  const artifact = JSON.parse(await readFile("out/KanisMarket.sol/KanisMarket.json", "utf8"));
  const { reader, writer } = localClients(rpc);
  const occupied = await reader.getChainId().then(() => true, () => false);
  if (occupied) throw new Error("RPC portu kullanımda. KANIS_RPC_PORT ile boş bir port seç.");

  const anvil = spawn(process.env.KANIS_ANVIL || "anvil", ["--host", "127.0.0.1", "--port", String(rpcPort), "--accounts", "128", "--silent"], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  children.push(anvil);
  let error: Error | undefined;
  anvil.once("error", (cause) => { error = cause; });

  const until = Date.now() + 10_000;
  while (await reader.getChainId().catch(() => 0) !== localChain.id) {
    if (error || anvil.exitCode !== null || Date.now() > until) throw error ?? new Error("Yerel Anvil başlatılamadı.");
    await sleep(150);
  }

  const accounts = (await writer.getAddresses()).map((address) => getAddress(address));
  const [creator, buyer, ...others] = accounts;
  const deployment = await writer.deployContract({ abi: marketAbi, bytecode: artifact.bytecode.object as Hex, account: creator });
  const deployed = await reader.waitForTransactionReceipt({ hash: deployment, pollingInterval: 200 });
  if (deployed.status !== "success" || !deployed.contractAddress) throw new Error("Dağıtım başarısız.");
  const scale = previewWeiPerTl;
  const created = await writer.writeContract({
    abi: marketAbi, address: deployed.contractAddress, account: creator, functionName: "createDeal",
    args: [{ ceiling: 1000n * scale, decrement: 20n * scale, minimumBuyers: 20, joinSeconds: 3600, bidSeconds: 20, deliverySeconds: 3600 }],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash: created, pollingInterval: 200 });
  if (receipt.status !== "success") throw new Error("Fırsat oluşturulamadı.");
  const config: ChainConfig = {
    mode: "local", rpc, contract: getAddress(deployed.contractAddress), buyer, merchants: others.slice(0, 3),
    deal: "1", fromBlock: receipt.blockNumber.toString(), weiPerTl: scale.toString(),
  };

  if (process.argv.includes("--prove")) {
    const local = await operator(config);
    await local.join();
    const seeded = await local.stress();
    const shards = await local.market.read.getShards([local.id]);
    await local.start();
    for (let bid = 0; bid < 7; bid++) await local.placeBid(defaultRules);
    const pool = await local.market.read.getDeal([local.id]);
    await fetch(rpc, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "evm_setNextBlockTimestamp", params: [Number(pool.bidUntil) + 1] }),
    }).then((response) => response.json()).then(({ error: rpcError }) => { if (rpcError) throw new Error(rpcError.message); });
    await local.close();
    const rebate = await local.rebate();
    const delivery = await local.redeem(await local.issue());
    const [, rebated, redeemed] = await local.market.read.positions([local.id, buyer]);
    if (seeded !== 50 || pool.buyers !== 51 || shards.some((count) => count === 0) || pool.price !== 710n * scale || !rebated || !redeemed) {
      throw new Error("Yerel prova sonucu: " + JSON.stringify({ seeded, shards, buyers: pool.buyers, priceTl: Number(pool.price / scale), rebated, redeemed }));
    }
    console.log(JSON.stringify({ buyers: pool.buyers, occupiedShards: shards.length, winningTl: Number(pool.price / scale), rebate: rebate.transactionHash, redemption: delivery.transactionHash }, null, 2));
    return;
  }

  const token = randomBytes(32).toString("hex");
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    stdio: "inherit",
    env: { ...process.env, KANIS_OPERATOR_TOKEN: token, KANIS_LOCAL_CONFIG: JSON.stringify(config) },
  });
  children.push(app);
  console.log("Yerel operatör: http://127.0.0.1:" + webPort + "/#operator=" + token);
  await new Promise<void>((resolve, reject) => {
    app.once("error", reject);
    app.once("exit", (code) => code === 0 ? resolve() : reject(new Error("Web uygulaması kapandı.")));
  });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await main();
} finally {
  stop();
}
