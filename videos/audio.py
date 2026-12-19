"""Mix the timed Turkish narration with a quiet original score."""

import json
from pathlib import Path
import shutil
import subprocess
import wave

import numpy as np


VIDEOS = Path(__file__).resolve().parent
ROOT = VIDEOS.parent
WORK = ROOT / ".kanis" / "video"
MEDIA = WORK / "media"
RATE = 48_000


def ffmpeg(*args, capture=False):
    return subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)],
        check=True,
        stdout=subprocess.PIPE if capture else None,
    ).stdout


def wav(path, data):
    with wave.open(str(path), "wb") as stream:
        stream.setnchannels(data.shape[1] if data.ndim == 2 else 1)
        stream.setsampwidth(2)
        stream.setframerate(RATE)
        stream.writeframes((np.clip(data, -1, 1) * 32767).astype("<i2").tobytes())


def score(seconds, boundaries):
    track = np.zeros((seconds * RATE, 2), dtype=np.float32)
    chords = [(45, 52, 57, 60), (41, 48, 55, 57), (43, 50, 57, 59), (40, 47, 55, 59)]
    for index, start in enumerate(range(0, seconds, 8)):
        length = min(11, seconds - start)
        time = np.arange(length * RATE) / RATE
        envelope = np.minimum(time / 2.4, 1) * np.minimum((length - time) / 2.5, 1)
        for note, pan in zip(chords[index % len(chords)], (0.38, 0.68, 0.32, 0.60)):
            hz = 440 * 2 ** ((note - 69) / 12)
            phase = 2 * np.pi * hz * time
            tone = np.sin(phase + 0.13 * np.sin(time * 1.4)) + 0.15 * np.sin(phase * 2)
            track[start * RATE:(start + length) * RATE] += (0.018 * tone * envelope)[:, None] * [1 - pan, pan]

    time = np.arange(RATE * 2) / RATE
    strike = 0.014 * (np.sin(2 * np.pi * 329.63 * time) + 0.22 * np.sin(2 * np.pi * 660 * time))
    strike *= (1 - np.exp(-50 * time)) * np.exp(-2.6 * time)
    for start in boundaries:
        end = min(seconds * RATE, start * RATE + len(time))
        track[start * RATE:end] += strike[:end - start * RATE, None] * [0.85, 0.52]

    time = np.arange(seconds * RATE) / RATE
    return track * (np.clip(time / 1.4, 0, 1) * np.clip((seconds - time) / 2.3, 0, 1))[:, None]


def decode(path, speed=1):
    data = ffmpeg("-i", path, "-af", f"atempo={speed:.6f}", "-ar", RATE, "-ac", 1, "-f", "f32le", "-", capture=True)
    return np.frombuffer(data, dtype="<f4")


def main():
    scenes = json.loads((VIDEOS / "film.json").read_text(encoding="utf-8"))
    seconds = sum(scene["seconds"] for scene in scenes)
    if seconds != 90:
        raise ValueError("The film must be exactly 90 seconds.")
    MEDIA.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(VIDEOS / "assets" / "kultepe.webp", MEDIA / "kultepe.webp")
    shutil.copyfile(ROOT / "public" / "erciyes.webp", MEDIA / "erciyes.webp")

    voice = np.zeros(seconds * RATE, dtype=np.float32)
    cues = []
    boundaries = []
    elapsed = 0
    for scene in scenes:
        boundaries.append(elapsed)
        track = WORK / "narration" / f'{scene["id"]}.mp3'
        timing = json.loads(track.with_suffix(".json").read_text(encoding="utf-8"))
        silence = 0.45
        content = decode(track)
        speed = max(1, len(content) / RATE / (scene["seconds"] - silence - 0.25))
        if speed > 1.18:
            raise ValueError(f'Narration is too long for {scene["id"]} at {speed:.2f}x.')
        if speed > 1:
            content = decode(track, speed)
        start = elapsed + silence
        offset = round(start * RATE)
        voice[offset:offset + len(content)] = content
        for line in timing["lines"]:
            cues.append({
                "start": start + line["start"] / speed,
                "end": min(elapsed + scene["seconds"], start + line["end"] / speed + 0.15),
                "text": line["text"],
            })
        elapsed += scene["seconds"]

    wav(WORK / "narration.wav", voice)
    wav(WORK / "score.wav", score(seconds, boundaries))
    ffmpeg(
        "-i", WORK / "narration.wav", "-i", WORK / "score.wav",
        "-filter_complex",
        "[0:a]highpass=f=75,acompressor=threshold=0.1:ratio=2.8:attack=10:release=120,"
        "aformat=channel_layouts=stereo[voice];"
        "[voice][1:a]amix=inputs=2:normalize=0,loudnorm=I=-16:LRA=8:TP=-1.5,aresample=48000",
        "-t", "90", "-c:a", "aac", "-b:a", "192k", MEDIA / "mix.m4a",
    )
    (MEDIA / "captions.json").write_text(json.dumps(cues, ensure_ascii=False), encoding="utf-8")
    print(f"{seconds} seconds, {len(cues)} timed subtitle cues")


if __name__ == "__main__":
    main()
