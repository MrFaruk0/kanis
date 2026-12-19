import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  createWalletClient, http, parseEther,
  type Address, type Hex, type LocalAccount,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { marketAbi } from "../lib/market-abi";
import { fromTl, localChain, makeClient, monadRpc, monadTestnet, writeMarket } from "../lib/chain";

export type Mode = "local" | "testnet";
export type DealView = {
  creator: Address; maxUnitPrice: bigint; minBidStep: bigint; minBuyers: number;
  auctionDuration: number; joinDuration: number; redeemDuration: number;
  joinDeadline: bigint; auctionEnd: bigint; redeemDeadline: bigint; lockedBuyers: number;
  redeemedCount: number; defaultClaimedCount: number; bondDistributed: bigint;
  winningMerchant: Address; winningPrice: bigint; winningBond: bigint; bidCount: number;
  winnerBondWithdrawn: boolean; status: number;
};

export const root = resolve(process.cwd());
export const localRpc = "http://127.0.0.1:8545";
export const explorerBase = "https://testnet.monadscan.com";

export function argValue(name: string, fallback?: string) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

export function hasArg(name: string) { return process.argv.includes(`--${name}`); }

export function keyFromString(value: string): Hex {
  const key = value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("Private key must be a 32-byte 0x-prefixed value.");
  return key as Hex;
}

export function accountFromKey(value: string): LocalAccount {
  return privateKeyToAccount(keyFromString(value));
}

function parseKeyText(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) throw new Error("Key JSON must be an array of strings.");
    return parsed;
  }
  return text.split(/\r?\n|,/).map((value) => value.split("#", 1)[0].trim()).filter(Boolean);
}

export function loadKeys(envName: string, fileFallback?: string): string[] {
  const inline = process.env[envName];
  const file = process.env[`${envName}_FILE`] ?? fileFallback;
  const keys = inline ? parseKeyText(inline) : file && existsSync(resolve(root, file))
    ? parseKeyText(readFileSync(resolve(root, file), "utf8")) : [];
  const accounts = keys.map(accountFromKey);
  const addresses = new Set(accounts.map((account) => account.address.toLowerCase()));
  if (addresses.size !== accounts.length) throw new Error(`${envName} contains duplicate account addresses.`);
  return keys;
}

export function deploymentPath(mode: Mode = "testnet") {
  return resolve(root, process.env.KANIS_DEPLOYMENT_FILE ?? (mode === "local" ? ".kanis/local-deployment.json" : ".kanis/deployment.json"));
}

export type Deployment = {
  mode: Mode; chainId: number; rpc: string; contract: Address; dealId: string;
  creator: Address; maxUnitPriceWei: string; minBidStepWei: string; minBuyers: number;
  auctionDuration: number; joinDuration: number; redeemDuration: number;
  contractTx: Hex; dealTx: Hex; createdAt: string; explorer?: string;
  contractBlock?: string; dealBlock?: string;
};

export function readDeployment(mode: Mode = "testnet"): Deployment {
  const path = deploymentPath(mode);
  if (!existsSync(path)) throw new Error(`Deployment file missing: ${path}`);
  const value = JSON.parse(readFileSync(path, "utf8")) as Deployment;
  if (!value.contract || !value.dealId) throw new Error(`Invalid deployment file: ${path}`);
  return value;
}

export function saveJson(path: string, value: unknown) {
  const target = resolve(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return target;
}

export function rpcFor(mode: Mode) {
  if (mode === "local") return localRpc;
  return process.env.KANIS_RPC_URL ?? process.env.MONAD_RPC_URL ?? monadRpc;
}

export function publicClient(mode: Mode, rpc = rpcFor(mode)) {
  return makeClient(mode, rpc);
}

export function walletFor(mode: Mode, key: string, rpc = rpcFor(mode)) {
  const account = accountFromKey(key);
  const chain = mode === "local" ? localChain : monadTestnet;
  return { account, client: createWalletClient({ account, chain, transport: http(rpc) }) };
}

export async function assertChain(mode: Mode, rpc = rpcFor(mode)) {
  const client = publicClient(mode, rpc);
  const id = await client.getChainId();
  const expected = mode === "local" ? localChain.id : monadTestnet.id;
  if (id !== expected) throw new Error(`Wrong RPC chain ID ${id}; expected ${expected}.`);
  return client;
}

export async function readDeal(client: ReturnType<typeof makeClient>, contract: Address, dealId: bigint): Promise<DealView> {
  return await client.readContract({ abi: marketAbi, address: contract, functionName: "getDeal", args: [dealId] }) as unknown as DealView;
}

export async function writeCall(
  client: ReturnType<typeof makeClient>, contract: Address, key: string,
  functionName: "createDeal" | "joinDeal" | "startAuction" | "bidLower" | "finalizeAuction" | "claimRebate" | "redeemVoucher" | "withdrawPending",
  args: readonly unknown[], value?: bigint,
) {
  const account = accountFromKey(key);
  return await writeMarket(client, contract, account, functionName as never, args as never, value);
}

export function tl(value: number) { return fromTl(value); }
export function mon(value: string) { return parseEther(value); }
export function txUrl(hash: string) { return `${explorerBase}/tx/${hash}`; }
