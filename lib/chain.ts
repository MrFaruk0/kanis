import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, http,
  type Address, type ContractFunctionArgs, type ContractFunctionName, type EncodeFunctionDataParameters,
  type LocalAccount,
} from "viem";
import { monadTestnet } from "viem/chains";
import { marketAbi } from "./market-abi";

export { monadTestnet };
export const localChain = defineChain({
  id: 31337,
  name: "Kaniş Local EVM",
  nativeCurrency: { name: "Local test MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
  testnet: true,
});

export const monadRpc = "https://testnet-rpc.monad.xyz";
const scale = process.env.NEXT_PUBLIC_KANIS_WEI_PER_TL;
export const defaultWeiPerTl = 10_000_000_000_000n;
export const weiPerTl = scale && /^[1-9]\d{0,15}$/.test(scale) ? BigInt(scale) : defaultWeiPerTl;
export const fromTl = (value: number) => BigInt(value) * weiPerTl;
export const toTl = (value: bigint) => Number(value) / Number(weiPerTl);

export function makeClient(mode: "local" | "testnet", rpc?: string) {
  const chain = mode === "local" ? localChain : monadTestnet;
  const url = rpc ?? (mode === "local" ? localChain.rpcUrls.default.http[0] : monadRpc);
  return createPublicClient({ chain, transport: http(url, { timeout: 8000, retryCount: 1 }), pollingInterval: 400 });
}

type MarketClient = ReturnType<typeof makeClient>;
type MutableName = ContractFunctionName<typeof marketAbi, "nonpayable" | "payable">;

export async function writeMarket<Name extends MutableName>(
  client: MarketClient,
  address: Address,
  account: LocalAccount,
  functionName: Name,
  args: ContractFunctionArgs<typeof marketAbi, "nonpayable" | "payable", Name>,
  value?: bigint,
) {
  if (await client.getChainId() !== client.chain.id) throw new Error("RPC beklenen test ağına bağlı değil.");
  const data = encodeFunctionData({ abi: marketAbi, functionName, args } as EncodeFunctionDataParameters<typeof marketAbi>);
  const wallet = createWalletClient({ account, chain: client.chain, transport: http(client.transport.url, { retryCount: 0 }) });
  const estimate = await client.estimateGas({ account, to: address, data, value });
  const gas = (estimate * 110n + 99n) / 100n;
  const [fees, balance] = await Promise.all([
    client.estimateFeesPerGas(), client.getBalance({ address: account.address }),
  ]);
  if (balance < gas * fees.maxFeePerGas + (value ?? 0n)) {
    throw new Error("Test cüzdanı işlem tutarı ve azami ağ ücreti için yetersiz.");
  }
  const started = performance.now();
  const hash = await wallet.sendTransaction({ chain: client.chain, to: address, data, value, gas, ...fees });
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 45_000 });
  if (receipt.status !== "success") throw new Error(`İşlem zincirde geri döndü (${hash}).`);
  const chargedGas = client.chain.id === monadTestnet.id ? gas : receipt.gasUsed;
  return { hash, blockNumber: receipt.blockNumber, latencyMs: Math.round(performance.now() - started), feeWei: chargedGas * receipt.effectiveGasPrice, receipt };
}
