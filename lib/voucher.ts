import { isAddress, maxUint256, type Address, type Hex, type LocalAccount } from "viem";

const types = {
  Voucher: [
    { name: "dealId", type: "uint256" },
    { name: "buyer", type: "address" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export async function makeVoucher(account: LocalAccount, chainId: number, contract: Address, dealId: bigint) {
  const nonce = (BigInt(crypto.getRandomValues(new Uint32Array(1))[0]) << 32n)
    | BigInt(crypto.getRandomValues(new Uint32Array(1))[0]);
  const buyer = account.address;
  const signature = await account.signTypedData({
    domain: { name: "KanisMarket", version: "1", chainId, verifyingContract: contract },
    types, primaryType: "Voucher", message: { dealId, buyer, nonce },
  });
  return JSON.stringify({ v: 1, chainId, contract, dealId: dealId.toString(), buyer, nonce: nonce.toString(), signature });
}

export function parseVoucher(payload: string, expected: { chainId: number; contract: Address; dealId: bigint }) {
  const invalid = () => new Error("Kupon geçersiz veya başka bir fırsata ait.");
  if (payload.length > 700) throw invalid();
  let data: unknown;
  try { data = JSON.parse(payload); } catch { throw invalid(); }
  if (!data || typeof data !== "object") throw invalid();
  const { v, chainId, contract, dealId, buyer, nonce, signature } = data as Record<string, unknown>;
  if (v !== 1 || chainId !== expected.chainId || typeof contract !== "string"
    || contract.toLowerCase() !== expected.contract.toLowerCase() || dealId !== expected.dealId.toString()
    || typeof buyer !== "string" || !isAddress(buyer, { strict: false })
    || typeof nonce !== "string" || !/^\d{1,78}$/.test(nonce) || BigInt(nonce) > maxUint256
    || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw invalid();
  return { buyer, nonce: BigInt(nonce), signature: signature as Hex };
}
