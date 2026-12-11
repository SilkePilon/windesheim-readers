// Spoken questions for voice: the site's "Stem" TTS voice, cached on disk per text+voice.
import { createHash } from "node:crypto";
import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { env } from "../../env";
import { getVoiceConfig } from "../../ai/providers";
import { aiStubEnabled, synthesize } from "../../ai/speech";
import { encodeMp3, tone } from "../../lib/audio-codec";

const dir = () => join(env.uploadDir, "discord-tts");
const inflight = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];
const MAX_PARALLEL = 2;

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** True when a TTS voice can be used (a key for its provider, or the dev stub). */
export async function ttsAvailable() {
  if (aiStubEnabled()) return true;
  const v = await getVoiceConfig();
  return !!v.apiKey;
}

/** Path to an MP3 of `text` spoken in `language`, or null when TTS isn't available or fails. */
export async function speech(text: string, language: "nl" | "en"): Promise<string | null> {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 1200);
  if (!clean) return null;
  const v = await getVoiceConfig();
  const stub = aiStubEnabled();
  if (!v.apiKey && !stub) return null;
  const key = createHash("sha1").update(`${stub ? "stub" : `${v.choice.provider}|${v.choice.model}|${v.choice.voice}`}|${language}|${clean}`).digest("hex");
  const path = join(dir(), `${key}.mp3`);
  if (await Bun.file(path).exists()) return path;
  const existing = inflight.get(key);
  if (existing) return existing;
  const job = slot(async () => {
    try {
      await mkdir(dir(), { recursive: true });
      const mp3 = stub ? encodeMp3(tone(400, 24000, 330)) : (await synthesize(clean, v.choice, v.apiKey, language)).mp3;
      await Bun.write(path, mp3);
      return path;
    } catch (err) {
      console.error("[discord] tts failed", err instanceof Error ? err.message : err);
      return null;
    } finally {
      inflight.delete(key);
    }
  });
  inflight.set(key, job);
  return job;
}

/** Delete cached speech not used for 30 days. */
export async function sweepSpeechCache(now = Date.now()) {
  let removed = 0;
  try {
    for (const f of await readdir(dir())) {
      const p = join(dir(), f);
      const s = await stat(p);
      if (now - s.atimeMs > 30 * 864e5 && now - s.mtimeMs > 30 * 864e5) {
        await unlink(p).catch(() => {});
        removed++;
      }
    }
  } catch {
    /* no cache yet */
  }
  return removed;
}
