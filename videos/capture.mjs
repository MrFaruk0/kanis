import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const work = new URL("../.kanis/video/", import.meta.url);
const media = new URL("media/", work);
const viewport = { width: 1440, height: 870 };
const app = process.env.KANIS_DEMO_URL || "https://kanis-one.vercel.app";
const marks = {};
await mkdir(media, { recursive: true });

const browser = await chromium.launch({ channel: process.env.KANIS_CHROME_CHANNEL || "chrome" });
try {
  const context = await browser.newContext({ viewport, recordVideo: { dir: fileURLToPath(work), size: viewport } });
  const origin = performance.now();
  const now = () => (performance.now() - origin) / 1000;
  const page = await context.newPage();
  await page.goto(app, { waitUntil: "networkidle" });
  await expect(page.getByText("Tarayıcı provası", { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  await page.addStyleTag({ content: `
    nextjs-portal { display: none !important }
    .recording-pointer { width: 23px; height: 23px; border: 2px solid #f5b96e; border-radius: 50%;
      background: #07090b72; box-shadow: 0 0 0 4px #f5b96e29; position: fixed;
      z-index: 10000; pointer-events: none; translate: -50% -50%; display: none }
    .recording-pointer[data-press] { background: #f5b96ea6 }
  ` });
  await page.evaluate(() => {
    const pointer = document.createElement("div");
    pointer.className = "recording-pointer";
    document.body.append(pointer);
    window.addEventListener("pointermove", (event) => {
      pointer.style.display = "block";
      pointer.style.left = event.clientX + "px";
      pointer.style.top = event.clientY + "px";
    });
    window.addEventListener("pointerdown", () => pointer.setAttribute("data-press", ""));
    window.addEventListener("pointerup", () => window.setTimeout(() => pointer.removeAttribute("data-press"), 160));
  });

  const button = (name) => page.getByRole("button", { name, exact: true }).last();
  const scroll = (selector, offset) => page.locator(selector).evaluate((element, top) => {
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - top);
  }, offset);
  async function click(name) {
    const target = button(name);
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error("Görünür düğme bulunamadı: " + name);
    await page.mouse.move(box.x + box.width * 0.68, box.y + box.height / 2, { steps: 18 });
    await pause(200);
    await page.mouse.down();
    await pause(100);
    await page.mouse.up();
  }

  await scroll(".tabs", 18);
  await pause(700);
  marks.pool = now();
  await pause(1550);
  await click("Ortak alıma katıl");
  await pause(1900);
  await click("50 alıcıyla stres testi");
  await expect(page.getByText("51 / 20 alıcı")).toBeVisible();
  await pause(3800);
  marks.poolEnd = now();
  await pause(1800);

  marks.auction = now();
  await pause(900);
  await click("Pazarlığı başlat");
  await expect(page.locator(".waterfall-panel").getByText("Tamamlandı", { exact: true })).toBeVisible({ timeout: 27_000 });
  await expect(page.getByText("710 TL", { exact: true }).first()).toBeVisible();
  await pause(1200);
  marks.auctionEnd = now();
  await pause(1800);

  await click("Esnaf & POS");
  await scroll(".pos-layout", 32);
  await pause(450);
  marks.pos = now();
  await pause(1500);
  await click("Fiyat farkını al");
  await expect(page.getByText("290 TL iade edildi")).toBeVisible();
  await pause(1900);
  await click("QR kuponu oluştur");
  await expect(page.getByText("Prova kuponu", { exact: true })).toBeVisible();
  await pause(3300);
  await click("QR kuponuyla tahsil et");
  await expect(button("Ödeme tamamlandı")).toBeDisabled();
  await pause(3400);
  marks.posEnd = now();
  await pause(1800);

  await click("Monad Telemetri");
  await scroll(".telemetry-layout", 30);
  await expect(page.getByText("eşzamanlı prova katılımı")).toBeVisible();
  await pause(500);
  marks.telemetry = now();
  const shards = await page.locator(".parallel > span").allTextContents();
  const counts = shards.map(Number);
  if (counts.length !== 16 || counts.some((count) => count < 1) || counts.reduce((a, b) => a + b, 0) !== 51) {
    throw new Error("Telemetri dağılımı beklenen 51 alıcıyla uyuşmuyor.");
  }
  await writeFile(new URL("stats.json", media), JSON.stringify({ buyers: 51, shards: counts }));
  await pause(8200);
  marks.telemetryEnd = now();
  await pause(1800);

  const recording = page.video();
  await context.close();
  await recording.saveAs(fileURLToPath(new URL("browser-preview.webm", work)));
} finally {
  await browser.close();
}

const clips = [["pool", 11], ["auction", 15], ["pos", 14], ["telemetry", 9]];
for (const [id, seconds] of clips) {
  const from = marks[id];
  const duration = marks[id + "End"] - from;
  const output = fileURLToPath(new URL(id + ".mp4", media));
  execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-ss", from.toFixed(3), "-t", duration.toFixed(3),
    "-i", fileURLToPath(new URL("browser-preview.webm", work)), "-an",
    "-vf", "setpts=" + seconds / duration + "*PTS,fps=30,tpad=stop_mode=clone:stop_duration=1",
    "-t", String(seconds), "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", output,
  ], { stdio: "inherit" });
  console.log(id + " · " + seconds + " s");
}
