// Audio for Discord voice without FFmpeg or native modules: MP3 → PCM with mpg123 (WASM),
// linear resampling to 48 kHz stereo s16le (what @discordjs/voice's Raw input expects; it
// Opus-encodes with opusscript), plus sound effects synthesized in code.
import { Readable } from "node:stream";
import { MPEGDecoder } from "mpg123-decoder";

export const RATE = 48_000;
export const CHANNELS = 2;

/** Streaming linear resampler: any rate, mono or stereo float → 48 kHz stereo s16le. */
export class Resampler {
  private t = 0;
  private prev: [number, number] = [0, 0];
  constructor(private readonly inRate: number) {}

  push(channels: Float32Array[]): Buffer {
    const left = channels[0];
    if (!left || !left.length) return Buffer.alloc(0);
    const right = channels[1] ?? left;
    const n = left.length;
    const step = this.inRate / RATE;
    const outMax = Math.ceil((n + 1) / step) + 2;
    const out = Buffer.alloc(outMax * 4);
    let o = 0;
    let t = this.t;
    while (t < n - 1) {
      const i = Math.floor(t);
      const f = t - i;
      const aL = i < 0 ? this.prev[0] : left[i]!;
      const aR = i < 0 ? this.prev[1] : right[i]!;
      const l = aL + (left[i + 1]! - aL) * f;
      const r = aR + (right[i + 1]! - aR) * f;
      out.writeInt16LE(toS16(l), o);
      out.writeInt16LE(toS16(r), o + 2);
      o += 4;
      t += step;
    }
    this.t = t - n;
    this.prev = [left[n - 1]!, right[n - 1]!];
    return out.subarray(0, o);
  }
}

const toS16 = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));

/** Decode MP3 bytes in chunks into a 48 kHz stereo PCM byte stream. */
export function mp3PcmStream(source: Uint8Array | AsyncIterable<Uint8Array>): Readable {
  async function* gen() {
    const decoder = new MPEGDecoder();
    await decoder.ready;
    let resampler: Resampler | null = null;
    try {
      const chunks: AsyncIterable<Uint8Array> =
        source instanceof Uint8Array
          ? (async function* () {
              for (let i = 0; i < source.length; i += 64 * 1024) yield source.subarray(i, i + 64 * 1024);
            })()
          : source;
      for await (const chunk of chunks) {
        const r = decoder.decode(chunk);
        if (!r.samplesDecoded) continue;
        resampler ??= new Resampler(r.sampleRate);
        const pcm = resampler.push(r.channelData);
        if (pcm.length) yield pcm;
      }
    } finally {
      decoder.free();
    }
  }
  return Readable.from(gen(), { objectMode: false });
}

/** Stream an MP3 file from disk. */
export function mp3FileStream(path: string): Readable {
  const file = Bun.file(path);
  return mp3PcmStream(file.stream() as unknown as AsyncIterable<Uint8Array>);
}

// ---------- sound effects ----------

interface Note {
  /** Frequency in Hz, or a chord. 0 = rest. */
  f: number | number[];
  ms: number;
  gain?: number;
  /** Decay time constant in ms (bell-like); default: flat with short fades. */
  decay?: number;
}

/** Render notes in sequence to 48 kHz stereo s16le. A warm tone: sine + a little 2nd/3rd harmonic. */
export function synth(notes: Note[], volume = 0.22): Buffer {
  const total = notes.reduce((a, n) => a + Math.round((n.ms / 1000) * RATE), 0);
  const out = Buffer.alloc(total * 4);
  let at = 0;
  for (const n of notes) {
    const len = Math.round((n.ms / 1000) * RATE);
    const freqs = (Array.isArray(n.f) ? n.f : [n.f]).filter((f) => f > 0);
    const fade = Math.min(len / 2, RATE * 0.008);
    for (let i = 0; i < len; i++) {
      if (!freqs.length) break;
      const tt = i / RATE;
      let s = 0;
      for (const f of freqs) {
        const w = 2 * Math.PI * f * tt;
        s += Math.sin(w) + 0.25 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w);
      }
      s /= freqs.length * 1.35;
      const env = Math.min(1, i / fade, (len - 1 - i) / fade) * (n.decay ? Math.exp((-tt * 1000) / n.decay) : 1);
      const v = toS16(s * env * volume * (n.gain ?? 1));
      out.writeInt16LE(v, (at + i) * 4);
      out.writeInt16LE(v, (at + i) * 4 + 2);
    }
    at += len;
  }
  return out;
}

/** Note frequencies (equal temperament, A4 = 440). */
const N = (name: string) => {
  const m = /^([A-G])(#?)(\d)$/.exec(name)!;
  const semis = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1] as "C"]! + (m[2] ? 1 : 0) + (Number(m[3]) - 4) * 12;
  return 440 * 2 ** (semis / 12);
};

export const SFX = {
  join: () => synth([{ f: N("C6"), ms: 70, decay: 120 }, { f: N("G6"), ms: 140, decay: 140 }], 0.18),
  tick: () => synth([{ f: N("A5"), ms: 55, decay: 30 }], 0.16),
  tock: () => synth([{ f: N("E5"), ms: 55, decay: 30 }], 0.16),
  go: () => synth([{ f: [N("C5"), N("E5"), N("G5"), N("C6")], ms: 420, decay: 260 }], 0.24),
  question: () => synth([{ f: N("E5"), ms: 80, decay: 90 }, { f: N("A5"), ms: 80, decay: 90 }, { f: N("C#6"), ms: 200, decay: 160 }], 0.2),
  hurry: () => synth([{ f: N("A5"), ms: 60, decay: 25 }, { f: 0, ms: 60 }, { f: N("A5"), ms: 60, decay: 25 }], 0.15),
  reveal: () => synth([{ f: [N("E6"), N("B6")], ms: 650, decay: 260 }], 0.2),
  checkpoint: () => synth([{ f: N("G5"), ms: 120, decay: 120 }, { f: N("D6"), ms: 260, decay: 200 }], 0.18),
  fanfare: () =>
    synth(
      [
        { f: N("C5"), ms: 110, decay: 160 },
        { f: N("E5"), ms: 110, decay: 160 },
        { f: N("G5"), ms: 110, decay: 160 },
        { f: N("C6"), ms: 220, decay: 200 },
        { f: 0, ms: 60 },
        { f: [N("C5"), N("E5"), N("G5"), N("C6")], ms: 900, decay: 520 },
      ],
      0.24,
    ),
  silence: (ms: number) => Buffer.alloc(Math.round((ms / 1000) * RATE) * 4),
};

export type SfxName = Exclude<keyof typeof SFX, "silence">;

/** A one-shot PCM buffer as a stream for createAudioResource. */
export const bufferStream = (b: Buffer) => Readable.from([b], { objectMode: false });
