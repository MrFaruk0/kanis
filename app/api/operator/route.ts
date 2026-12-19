import { timingSafeEqual } from "node:crypto";
import type { ChainConfig } from "../../../lib/chain";
import { operator, readRules } from "../../../lib/local-operator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorize(request: Request): ChainConfig | null {
  const expected = process.env.KANIS_OPERATOR_TOKEN;
  const rawConfig = process.env.KANIS_LOCAL_CONFIG;
  const token = request.headers.get("x-kanis-operator");
  if (!expected || !rawConfig || !token || !/^[a-f0-9]{64}$/.test(token) ||
      !/^127\.0\.0\.1:\d+$/.test(request.headers.get("host") ?? "")) return null;
  if (!timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(expected, "hex"))) return null;
  return JSON.parse(rawConfig) as ChainConfig;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function GET(request: Request) {
  const config = authorize(request);
  return config ? json(config) : json({ error: "Yerel operatör bulunamadı." }, 404);
}

let active = false;

export async function POST(request: Request) {
  const config = authorize(request);
  if (!config) return json({ error: "Yerel operatör bulunamadı." }, 404);
  if (active) return json({ error: "Yerel işlem sırada." }, 409);

  active = true;
  try {
    const { action, rules, payload } = await request.json() as { action?: string; rules?: unknown; payload?: unknown };
    const service = await operator(config);
    const started = performance.now();
    switch (action) {
      case "join":
      case "start":
      case "close":
      case "rebate":
      case "refund": {
        const receipt = await service[action]();
        return json({ hash: receipt.transactionHash, receiptMs: Math.round(performance.now() - started) });
      }
      case "bid":
        await service.placeBid(readRules(rules));
        return json({ ok: true });
      case "stress":
        return json({ seeded: await service.stress() });
      case "issue":
        return json({ voucher: await service.issue() });
      case "redeem": {
        if (typeof payload !== "string" || payload.length > 700) return json({ error: "Geçersiz kupon." }, 400);
        const receipt = await service.redeem(payload);
        return json({ hash: receipt.transactionHash, receiptMs: Math.round(performance.now() - started) });
      }
      default:
        return json({ error: "Bilinmeyen operatör işlemi." }, 400);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n", 1)[0] : "Yerel işlem başarısız.";
    return json({ error: message.slice(0, 240) }, 400);
  } finally {
    active = false;
  }
}
