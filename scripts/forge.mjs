import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const binary = resolve(".kanis", "bin", process.platform === "win32" ? "forge.exe" : "forge");
const result = spawnSync(process.env.FORGE_BIN ?? (existsSync(binary) ? binary : "forge"), process.argv.slice(2), {
  stdio: "inherit", windowsHide: true,
});
if (result.error) console.error("Foundry forge bulunamadı. PATH veya FORGE_BIN üzerinden konumunu belirt.");
process.exitCode = result.status ?? 1;
