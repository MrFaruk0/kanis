import { spawnSync } from "node:child_process";

const binary = process.env.KANIS_FORGE || "forge";
const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
if (result.error) {
  console.error("Foundry kurulumu gerekli. forge PATH üzerinde bulunmalı veya KANIS_FORGE ayarlanmalı.");
}
process.exitCode = result.status ?? 1;
