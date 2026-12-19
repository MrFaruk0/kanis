import { encodeFunctionData, keccak256, parseEther, type Address, type Hex } from "viem";
import { marketAbi } from "../lib/market-abi";
import {
  accountFromKey, argValue, assertChain, hasArg, loadKeys, readDeal,
  readDeployment, saveJson, txUrl, walletFor,
  type Deployment, type Mode,
} from "./_runtime";

export type JoinResult = {
  index: number; buyer: Address; hash?: string; blockNumber?: string;
  latencyMs?: number; feeWei?: string; error?: string; status?: "already";
};

type PreparedJoin = JoinResult & { raw?: Hex; gas?: bigint };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function publicError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = message.match(/Status: (\d{3})/)?.[1];
  return status ? `RPC HTTP ${status}` : message.split("\n")[0].replace(/0x[0-9a-fA-F]{64,}/g, "0x…").slice(0, 180);
}

async function fundShortfalls(
  client: Awaited<ReturnType<typeof assertChain>>, funderKey: string,
  accounts: ReturnType<typeof accountFromKey>[], required: bigint, rpc: string,
) {
  const wallet = walletFor(client.chain.id === 31337 ? "local" : "testnet", funderKey, rpc).client;
  for (const account of accounts) {
    const balance = await client.getBalance({ address: account.address });
    if (balance >= required) continue;
    const amount = required - balance;
    const hash = await wallet.sendTransaction({ chain: client.chain, to: account.address, value: amount });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`Buyer funding reverted: ${hash}`);
  }
}

export async function runParallelJoin(options: {
  mode?: Mode; deployment?: Deployment; keys?: string[]; fund?: boolean; output?: string;
} = {}) {
  const mode = options.mode ?? "testnet";
  const deployment = options.deployment ?? readDeployment(mode);
  const client = await assertChain(mode, process.env.KANIS_RPC_URL ?? deployment.rpc);
  const keys = options.keys ?? loadKeys("KANIS_BUYER_KEYS", ".kanis/buyers.keys");
  if (keys.length < 50) throw new Error(`Need 50 distinct buyer keys; found ${keys.length}.`);
  const selected = keys.slice(0, 50);
  const accounts = selected.map(accountFromKey);
  if (new Set(accounts.map((account) => account.address)).size !== 50) throw new Error("Need 50 distinct buyer accounts.");
  const dealId = BigInt(deployment.dealId);
  const deal = await readDeal(client, deployment.contract, dealId);
  if (deal.status !== 0) throw new Error(`Deal ${deployment.dealId} is not OPEN (status ${deal.status}).`);
  const positions = await Promise.all(accounts.map((account) => client.readContract({
    abi: marketAbi, address: deployment.contract, functionName: "getPosition", args: [dealId, account.address],
  })));
  const shouldFund = options.fund ?? (hasArg("fund") || process.env.KANIS_FUND_BUYERS === "1");
  if (shouldFund) {
    const funderKeys = loadKeys("KANIS_DEPLOYER_KEY", ".kanis/monad.key");
    if (funderKeys.length !== 1) throw new Error("Funding requested but no single deployer/funder key is configured.");
    const reserve = parseEther(process.env.KANIS_BUYER_GAS_RESERVE ?? "0.02");
    await fundShortfalls(client, funderKeys[0], accounts.filter((_, index) => positions[index].deposited === 0n),
      deal.maxUnitPrice + reserve, process.env.KANIS_RPC_URL ?? deployment.rpc);
  }
  const data = encodeFunctionData({ abi: marketAbi, functionName: "joinDeal", args: [dealId] });
  const fees = await client.estimateFeesPerGas();
  async function prepare(index: number): Promise<PreparedJoin> {
    const account = accounts[index];
    const buyer = account.address;
    const row = { index: index + 1, buyer };
    if (positions[index].deposited > 0n) return { ...row, status: "already" };
    try {
      const value = deal.maxUnitPrice;
      const [estimate, nonce, balance] = await Promise.all([
        client.estimateGas({ account, to: deployment.contract, data, value }),
        client.getTransactionCount({ address: buyer, blockTag: "pending" }),
        client.getBalance({ address: buyer }),
      ]);
      const gas = (estimate * 110n + 99n) / 100n;
      if (balance < value + gas * fees.maxFeePerGas) throw new Error("Buyer balance below deposit plus maximum network fee.");
      const raw = await account.signTransaction({
        chainId: client.chain.id, to: deployment.contract, data, value, nonce, gas, type: "eip1559", ...fees,
      });
      return { ...row, raw, gas };
    } catch (error) {
      return { ...row, error: publicError(error) };
    }
  }
  const batchSize = mode === "testnet" ? 8 : 50;
  const prepared: PreparedJoin[] = [];
  for (let offset = 0; offset < accounts.length; offset += batchSize) {
    prepared.push(...await Promise.all(accounts.slice(offset, offset + batchSize).map((_, index) => prepare(offset + index))));
    if (offset + batchSize < accounts.length) await sleep(1000);
  }
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const results = await Promise.all(prepared.map(async ({ raw, gas, ...row }): Promise<JoinResult> => {
    if (!raw || !gas) return row;
    const submittedAt = performance.now();
    const hash = keccak256(raw);
    try {
      await client.sendRawTransaction({ serializedTransaction: raw as `0x02${string}` });
    } catch (error) {
      // The response can be lost after the node has accepted the exact signed transaction.
      try { await client.getTransaction({ hash }); } catch { return { ...row, error: publicError(error) }; }
    }
    try {
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 45_000, pollingInterval: 750 });
      if (receipt.status !== "success") return { ...row, error: `Join reverted: ${hash}` };
      const charged = mode === "testnet" ? gas : receipt.gasUsed;
      return { ...row, hash, blockNumber: receipt.blockNumber.toString(), latencyMs: Math.round(performance.now() - submittedAt),
        feeWei: (charged * receipt.effectiveGasPrice).toString() };
    } catch (error) {
      return { ...row, error: publicError(error) };
    }
  }));
  const submittedTogether = prepared.filter((row) => row.raw).length;
  const succeeded = results.filter((row) => row.hash || row.status === "already").length;
  const report = {
    mode, contract: deployment.contract, dealId: deployment.dealId,
    startedAt, elapsedMs: Math.round(performance.now() - started), submittedTogether,
    succeeded, failed: results.length - succeeded,
    results: results.map((result) => ({ ...result, txUrl: mode === "testnet" && result.hash ? txUrl(result.hash) : undefined })),
  };
  const output = options.output ?? `.kanis/parallel-join-${Date.now()}.json`;
  saveJson(output, report);
  for (const result of results) {
    console.log(`${String(result.index).padStart(2, "0")} ${result.buyer} ${result.hash ?? result.status ?? `FAILED ${result.error}`}${result.latencyMs === undefined ? "" : ` ${result.latencyMs}ms block=${result.blockNumber}`}`);
  }
  console.log(JSON.stringify({ ...report, output }, null, 2));
  if (succeeded !== 50) throw new Error(`Only ${succeeded}/50 join transactions succeeded; inspect ${output}.`);
  return { report, accounts, keys };
}

if (process.argv[1]?.endsWith("parallel-join.ts")) {
  void runParallelJoin({ mode: (argValue("mode", "testnet") as Mode) }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
