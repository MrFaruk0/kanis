import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error("ELEVENLABS_API_KEY .env.local içinde olmalı.");

const voice = "N2FBE4YTmkEcLbmsoKSy"; // Ugur Kocaoglu - Clear & Engaging
const model = "eleven_multilingual_v2";
const settings = { stability: 0.56, similarity_boost: 0.82, style: 0.12, use_speaker_boost: true, speed: 1.03 };
const scenes = JSON.parse(await readFile(new URL("film.json", import.meta.url), "utf8"));
const directory = new URL("../.kanis/video/narration/", import.meta.url);
await mkdir(directory, { recursive: true });

async function synthesize(input) {
  const endpoint = "https://api.elevenlabs.io/v1/text-to-speech/" + voice + "/with-timestamps?output_format=mp3_44100_128";
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(65_000),
    });
    if (response.ok) return response.json();
    const body = await response.json().catch(() => ({}));
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    throw new Error("ElevenLabs HTTP " + response.status + " (" + (body.detail?.status ?? "unknown") + ")");
  }
}

for (const scene of scenes) {
  const input = { text: scene.lines.join(" "), model_id: model, language_code: "tr", voice_settings: settings };
  const fingerprint = createHash("sha256").update(JSON.stringify([voice, input])).digest("hex");
  const metadata = new URL(scene.id + ".json", directory);
  const track = new URL(scene.id + ".mp3", directory);
  const cached = await readFile(metadata, "utf8").then(JSON.parse).catch(() => null);
  if (cached?.fingerprint === fingerprint && await readFile(track).then(() => true, () => false)) continue;

  const result = await synthesize(input);
  const { audio_base64: audio, alignment } = result;
  if (!audio || alignment?.characters?.join("") !== input.text) {
    throw new Error("Ses hizalaması metinle uyuşmuyor: " + scene.id);
  }
  let offset = 0;
  const lines = scene.lines.map((text) => {
    const length = Array.from(text).length;
    const start = alignment.character_start_times_seconds[offset];
    const end = alignment.character_end_times_seconds[offset + length - 1];
    offset += length + 1;
    return { text, start, end };
  });
  await writeFile(track, Buffer.from(audio, "base64"));
  await writeFile(metadata, JSON.stringify({ fingerprint, lines }));
  console.log(scene.id + " · " + lines.at(-1).end.toFixed(2) + " s");
}
