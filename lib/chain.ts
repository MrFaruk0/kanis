import { defineChain, getAddress, isAddress, isHex, type Address, type Hex } from "viem";

export const localChain = defineChain({
  id: 31337,
  name: "Yerel EVM",
  nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

export const testnetChain = defineChain({
  id: 10143,
  name: "Monad Testnet",
  nativeCurrency: { name: "Test MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet-rpc.monad.xyz"] } },
  blockExplorers: { default: { name: "MonadScan", url: "https://testnet.monadscan.com" } },
});

export type ChainConfig = {
  mode: "local" | "testnet";
  rpc: string;
  contract: Address;
  deal: string;
  fromBlock: string;
  weiPerTl: string;
  merchants: readonly Address[];
  buyer?: Address;
};

export function testnetConfig(): ChainConfig | null {
  const contract = process.env.NEXT_PUBLIC_KANIS_CONTRACT;
  const deal = process.env.NEXT_PUBLIC_KANIS_DEAL;
  const fromBlock = process.env.NEXT_PUBLIC_KANIS_FROM_BLOCK;
  const weiPerTl = process.env.NEXT_PUBLIC_KANIS_WEI_PER_TL ?? "1000000000000";
  if (!contract || !isAddress(contract) || !deal || !/^[1-9]\d*$/.test(deal) ||
      !fromBlock || !/^\d+$/.test(fromBlock) || !/^[1-9]\d*$/.test(weiPerTl)) return null;
  return {
    mode: "testnet",
    rpc: process.env.NEXT_PUBLIC_KANIS_RPC || testnetChain.rpcUrls.default.http[0],
    contract: getAddress(contract), deal, fromBlock, weiPerTl,
    merchants: (process.env.NEXT_PUBLIC_KANIS_MERCHANTS ?? "").split(",")
      .map((value) => value.trim()).filter((value) => isAddress(value)).map((value) => getAddress(value)),
  };
}

export function voucherData(config: ChainConfig, buyer: Address, nonce: bigint) {
  return {
    domain: {
      name: "KanisMarket", version: "1", verifyingContract: config.contract,
      chainId: config.mode === "local" ? localChain.id : testnetChain.id,
    },
    types: {
      Voucher: [
        { name: "dealId", type: "uint256" },
        { name: "buyer", type: "address" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "Voucher",
    message: { dealId: BigInt(config.deal), buyer, nonce },
  } as const;
}

export function packVoucher(config: ChainConfig, buyer: Address, nonce: bigint, signature: Hex) {
  const chain = config.mode === "local" ? localChain : testnetChain;
  return ["kanis", chain.id, config.contract, config.deal, buyer, nonce, signature].join(":");
}

export function unpackVoucher(config: ChainConfig, payload: string) {
  const [scheme, chain, address, deal, buyer, rawNonce, signature, extra] = payload.trim().split(":");
  const expected = config.mode === "local" ? localChain : testnetChain;
  if (extra !== undefined || scheme !== "kanis" || chain !== String(expected.id) || !address ||
      address.toLowerCase() !== config.contract.toLowerCase() || deal !== config.deal ||
      !buyer || !isAddress(buyer) || !rawNonce || !/^\d{1,78}$/.test(rawNonce) ||
      !signature || !isHex(signature, { strict: true }) || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("Bu fırsata ait geçerli bir kupon gir.");
  }
  const nonce = BigInt(rawNonce);
  if (nonce >= 1n << 256n) throw new Error("Geçersiz kupon numarası.");
  return { buyer: getAddress(buyer), nonce, signature };
}
