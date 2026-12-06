// SignalR client for Blazor Server's "blazorpack" hub protocol (MessagePack
// hub messages, each prefixed with a 7-bit varint length). No browser needed.
import { decode, encode } from "@msgpack/msgpack";

export const RECORD_SEPARATOR = "\u001e";
export const HANDSHAKE = `{"protocol":"blazorpack","version":1}${RECORD_SEPARATOR}`;

export const MessageType = {
  Invocation: 1,
  StreamItem: 2,
  Completion: 3,
  StreamInvocation: 4,
  CancelInvocation: 5,
  Ping: 6,
  Close: 7,
} as const;

export type HubMessage =
  | { type: 1; invocationId: string | null; target: string; args: unknown[] }
  | { type: 3; invocationId: string; error?: string; result?: unknown }
  | { type: 6 }
  | { type: 7; error: string | null; allowReconnect?: boolean }
  | { type: number; raw: unknown[] };

// ---- varint framing -------------------------------------------------------

export function encodeVarint(n: number): Uint8Array {
  if (n < 0 || !Number.isInteger(n)) throw new Error(`bad varint ${n}`);
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Uint8Array.from(out);
}

export function frame(payload: Uint8Array): Uint8Array {
  const len = encodeVarint(payload.length);
  const out = new Uint8Array(len.length + payload.length);
  out.set(len, 0);
  out.set(payload, len.length);
  return out;
}

/** Splits a buffer into complete frames; returns the unconsumed rest. */
export function splitFrames(buf: Uint8Array): { frames: Uint8Array[]; rest: Uint8Array } {
  const frames: Uint8Array[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let len = 0;
    let shift = 0;
    let i = pos;
    let complete = false;
    while (i < buf.length && i - pos < 5) {
      const b = buf[i++]!;
      len += (b & 0x7f) * 2 ** shift;
      shift += 7;
      if ((b & 0x80) === 0) {
        complete = true;
        break;
      }
    }
    if (!complete) {
      if (i - pos >= 5) throw new Error("varint length prefix too long");
      break;
    }
    if (i + len > buf.length) break;
    frames.push(buf.subarray(i, i + len));
    pos = i + len;
  }
  return { frames, rest: buf.subarray(pos) };
}

// ---- hub messages ---------------------------------------------------------

export function encodeInvocation(invocationId: string | null, target: string, args: unknown[]): Uint8Array {
  return frame(encode([MessageType.Invocation, {}, invocationId, target, args, []]));
}

export function encodePing(): Uint8Array {
  return frame(encode([MessageType.Ping]));
}

export function decodeHubMessage(payload: Uint8Array): HubMessage {
  const arr = decode(payload) as unknown[];
  if (!Array.isArray(arr) || typeof arr[0] !== "number") throw new Error("hub message is not an array");
  switch (arr[0]) {
    case MessageType.Invocation:
      return { type: 1, invocationId: (arr[2] as string | null) ?? null, target: arr[3] as string, args: (arr[4] as unknown[]) ?? [] };
    case MessageType.Completion: {
      const kind = arr[3] as number; // 1 error, 2 void, 3 result
      if (kind === 1) return { type: 3, invocationId: arr[2] as string, error: arr[4] as string };
      return { type: 3, invocationId: arr[2] as string, result: kind === 3 ? arr[4] : undefined };
    }
    case MessageType.Ping:
      return { type: 6 };
    case MessageType.Close:
      return { type: 7, error: (arr[1] as string | null) ?? null, allowReconnect: arr[2] as boolean | undefined };
    default:
      return { type: arr[0], raw: arr };
  }
}

// ---- connection ------------------------------------------------------------

export type FrameLog = (dir: "in" | "out", payload: Uint8Array | string) => void;

export interface HubOptions {
  /** e.g. https://dpd.hbo-ict.org */
  origin: string;
  /** Cookie header value; never logged. */
  cookie?: string;
  userAgent: string;
  WebSocket?: typeof WebSocket;
  fetch?: typeof fetch;
  onFrame?: FrameLog;
}

export class BlazorHub {
  private ws!: WebSocket;
  private buf = new Uint8Array(0);
  private nextId = 0;
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private handlers: ((m: Extract<HubMessage, { type: 1 }>) => void)[] = [];
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  closed: Promise<string | null>;
  private resolveClosed!: (reason: string | null) => void;

  constructor(private opts: HubOptions) {
    this.closed = new Promise((r) => (this.resolveClosed = r));
  }

  onInvocation(fn: (m: Extract<HubMessage, { type: 1 }>) => void): void {
    this.handlers.push(fn);
  }

  async connect(): Promise<void> {
    const f = this.opts.fetch ?? fetch;
    const headers: Record<string, string> = { "User-Agent": this.opts.userAgent, "X-Requested-With": "XMLHttpRequest" };
    if (this.opts.cookie) headers.Cookie = this.opts.cookie;
    const res = await f(`${this.opts.origin}/_blazor/negotiate?negotiateVersion=1`, { method: "POST", headers });
    if (!res.ok) throw new Error(`negotiate failed: HTTP ${res.status}`);
    const neg = (await res.json()) as { connectionToken?: string; availableTransports?: { transport: string }[] };
    if (!neg.connectionToken) throw new Error("negotiate: no connectionToken");
    if (!neg.availableTransports?.some((t) => t.transport === "WebSockets")) throw new Error("negotiate: no WebSockets transport");

    const WS = this.opts.WebSocket ?? WebSocket;
    const url = `${this.opts.origin.replace(/^http/, "ws")}/_blazor?id=${encodeURIComponent(neg.connectionToken)}`;
    const wsHeaders: Record<string, string> = { "User-Agent": this.opts.userAgent, Origin: this.opts.origin };
    if (this.opts.cookie) wsHeaders.Cookie = this.opts.cookie;
    // Bun's WebSocket accepts { headers }; the DOM typing doesn't know it.
    this.ws = new (WS as unknown as new (u: string, o: unknown) => WebSocket)(url, { headers: wsHeaders });
    this.ws.binaryType = "arraybuffer";

    let handshakeDone: (err?: Error) => void;
    const handshake = new Promise<void>((resolve, reject) => {
      handshakeDone = (err) => (err ? reject(err) : resolve());
    });
    let shook = false;

    this.ws.onopen = () => {
      this.opts.onFrame?.("out", HANDSHAKE);
      this.ws.send(HANDSHAKE);
    };
    this.ws.onerror = () => handshakeDone(new Error("websocket error"));
    this.ws.onclose = (ev) => {
      clearInterval(this.pingTimer);
      if (!shook) handshakeDone(new Error(`websocket closed before handshake (${ev.code})`));
      for (const p of this.pending.values()) p.reject(new Error("connection closed"));
      this.pending.clear();
      this.resolveClosed(ev.reason || null);
    };
    this.ws.onmessage = (ev) => {
      let data: Uint8Array = typeof ev.data === "string" ? new TextEncoder().encode(ev.data) : new Uint8Array(ev.data as ArrayBuffer);
      if (!shook) {
        // Handshake reply is JSON terminated by 0x1e; binary frames may follow in the same message.
        const end = data.indexOf(0x1e);
        if (end < 0) return handshakeDone(new Error("bad handshake reply"));
        const text = new TextDecoder().decode(data.subarray(0, end));
        this.opts.onFrame?.("in", text + RECORD_SEPARATOR);
        const reply = JSON.parse(text) as { error?: string };
        if (reply.error) return handshakeDone(new Error(`handshake: ${reply.error}`));
        shook = true;
        handshakeDone();
        data = data.subarray(end + 1);
        if (data.length === 0) return;
      }
      this.receive(data);
    };
    await handshake;
    this.pingTimer = setInterval(() => this.sendRaw(encodePing()), 10_000);
  }

  private receive(chunk: Uint8Array): void {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    const { frames, rest } = splitFrames(merged);
    this.buf = rest.slice();
    for (const payload of frames) {
      this.opts.onFrame?.("in", payload);
      const msg = decodeHubMessage(payload);
      if (msg.type === MessageType.Invocation) {
        for (const h of this.handlers) h(msg as Extract<HubMessage, { type: 1 }>);
      } else if (msg.type === MessageType.Completion) {
        const m = msg as Extract<HubMessage, { type: 3 }>;
        const p = this.pending.get(m.invocationId);
        this.pending.delete(m.invocationId);
        if (m.error !== undefined) p?.reject(new Error(m.error));
        else p?.resolve(m.result);
      } else if (msg.type === MessageType.Close) {
        this.ws.close();
      }
    }
  }

  private sendRaw(framed: Uint8Array): void {
    if (this.ws.readyState !== 1) return;
    this.opts.onFrame?.("out", splitFrames(framed).frames[0]!);
    this.ws.send(framed as Uint8Array<ArrayBuffer>);
  }

  /** Fire-and-forget hub call (no invocation id). */
  send(target: string, ...args: unknown[]): void {
    this.sendRaw(encodeInvocation(null, target, args));
  }

  invoke<T = unknown>(target: string, ...args: unknown[]): Promise<T> {
    const id = String(this.nextId++);
    const p = new Promise<T>((resolve, reject) => this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject }));
    this.sendRaw(encodeInvocation(id, target, args));
    return p;
  }

  close(): void {
    clearInterval(this.pingTimer);
    if (this.ws && this.ws.readyState === 1) this.ws.close(1000);
  }
}
