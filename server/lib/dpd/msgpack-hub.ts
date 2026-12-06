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

export interface InvocationMessage {
  type: typeof MessageType.Invocation;
  invocationId: string | null;
  target: string;
  args: unknown[];
}
export interface CompletionMessage {
  type: typeof MessageType.Completion;
  invocationId: string;
  error?: string;
  result?: unknown;
}
export interface PingMessage {
  type: typeof MessageType.Ping;
}
export interface CloseMessage {
  type: typeof MessageType.Close;
  error: string | null;
  allowReconnect?: boolean;
}
/** Stream items, cancel invocations and anything newer: not used by Blazor Server. */
export interface UnknownMessage {
  type: "unknown";
  messageType: number;
  raw: unknown[];
}
export type HubMessage = InvocationMessage | CompletionMessage | PingMessage | CloseMessage | UnknownMessage;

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
    case MessageType.Invocation: {
      const [, , invocationId, target, args] = arr;
      if (typeof target !== "string" || (args !== undefined && !Array.isArray(args))) throw new Error("malformed invocation");
      return { type: MessageType.Invocation, invocationId: typeof invocationId === "string" ? invocationId : null, target, args: args ?? [] };
    }
    case MessageType.Completion: {
      const [, , invocationId, kind, result] = arr; // kind: 1 error, 2 void, 3 result
      if (typeof invocationId !== "string") throw new Error("malformed completion");
      if (kind === 1) return { type: MessageType.Completion, invocationId, error: String(result) };
      return { type: MessageType.Completion, invocationId, result: kind === 3 ? result : undefined };
    }
    case MessageType.Ping:
      return { type: MessageType.Ping };
    case MessageType.Close:
      return { type: MessageType.Close, error: typeof arr[1] === "string" ? arr[1] : null, allowReconnect: arr[2] as boolean | undefined };
    default:
      return { type: "unknown", messageType: arr[0], raw: arr };
  }
}

// ---- connection ------------------------------------------------------------

export type FrameLog = (dir: "in" | "out", payload: Uint8Array | string) => void;

/**
 * network: the connection failed or went away (DPD unavailable).
 * protocol: DPD said something we don't understand, or closed with an error.
 */
export class HubError extends Error {
  /**
   * `message` is always a fixed label of ours, never server text. `cause` may
   * hold the original error for local debugging; never log or serialise it.
   */
  constructor(
    readonly reason: "network" | "protocol",
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "HubError";
  }
}

export interface HubOptions {
  /** e.g. https://dpd.hbo-ict.org */
  origin: string;
  /** Cookie header value; never logged. */
  cookie?: string;
  userAgent: string;
  WebSocket?: typeof WebSocket;
  fetch?: typeof fetch;
  /** Aborting closes the hub (and cancels negotiate). */
  signal?: AbortSignal;
  /** Raw frames in and out, for recordings. They hold session data: never log them. */
  onFrame?: FrameLog;
}

const OPEN = 1;
const PING_MS = 10_000;

export class BlazorHub {
  private ws: WebSocket | undefined;
  private buf = new Uint8Array(0);
  private nextId = 0;
  private pending = new Map<string, { target: string; resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private handlers: ((m: InvocationMessage) => void)[] = [];
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private onHandshake: ((err?: HubError) => void) | undefined;
  private ended: HubError | null | undefined;
  /** Resolves once the hub has shut down: null after close(), otherwise why it failed. */
  readonly closed: Promise<HubError | null>;
  private resolveClosed!: (reason: HubError | null) => void;

  constructor(private opts: HubOptions) {
    this.closed = new Promise((r) => (this.resolveClosed = r));
  }

  /** Server → client invocations. A handler that throws fails the whole hub. */
  onInvocation(fn: (m: InvocationMessage) => void): void {
    this.handlers.push(fn);
  }

  /** Why the hub shut down; undefined while it is still running. */
  get failure(): HubError | null | undefined {
    return this.ended;
  }

  async connect(): Promise<void> {
    const signal = this.opts.signal;
    if (signal?.aborted) throw new HubError("network", "aborted");
    signal?.addEventListener("abort", () => this.shutdown(new HubError("network", "aborted")), { once: true });

    const headers: Record<string, string> = { "User-Agent": this.opts.userAgent, "X-Requested-With": "XMLHttpRequest" };
    if (this.opts.cookie) headers.Cookie = this.opts.cookie;
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(`${this.opts.origin}/_blazor/negotiate?negotiateVersion=1`, { method: "POST", headers, signal });
    } catch {
      throw new HubError("network", "negotiate request failed");
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      const down = res.status >= 500 || res.status === 429 || res.headers.get("cf-mitigated") === "challenge";
      throw new HubError(down ? "network" : "protocol", `negotiate failed: HTTP ${res.status}`);
    }
    let neg: { connectionToken?: unknown; availableTransports?: { transport?: unknown }[] };
    try {
      neg = (await res.json()) as typeof neg;
    } catch {
      throw new HubError("protocol", "negotiate: reply is not JSON");
    }
    if (typeof neg.connectionToken !== "string" || !neg.connectionToken) throw new HubError("protocol", "negotiate: no connectionToken");
    if (!neg.availableTransports?.some((t) => t.transport === "WebSockets")) throw new HubError("protocol", "negotiate: no WebSockets transport");
    if (this.ended !== undefined) throw this.ended ?? new HubError("network", "closed");

    const WS = this.opts.WebSocket ?? WebSocket;
    const url = `${this.opts.origin.replace(/^http/, "ws")}/_blazor?id=${encodeURIComponent(neg.connectionToken)}`;
    const wsHeaders: Record<string, string> = { "User-Agent": this.opts.userAgent, Origin: this.opts.origin };
    if (this.opts.cookie) wsHeaders.Cookie = this.opts.cookie;
    try {
      // Bun's WebSocket accepts { headers }; the DOM typing doesn't know it.
      this.ws = new (WS as unknown as new (u: string, o: unknown) => WebSocket)(url, { headers: wsHeaders });
    } catch {
      const err = new HubError("network", "websocket could not be opened");
      this.shutdown(err);
      throw err;
    }
    // Created only once the socket exists, so a failed constructor leaves no promise to reject.
    const handshake = new Promise<void>((resolve, reject) => {
      this.onHandshake = (err) => (err ? reject(err) : resolve());
    });
    this.ws.binaryType = "arraybuffer";
    this.ws.onopen = () => {
      try {
        this.opts.onFrame?.("out", HANDSHAKE);
        this.ws!.send(HANDSHAKE);
      } catch {
        this.shutdown(new HubError("network", "handshake could not be sent"));
      }
    };
    this.ws.onerror = () => this.shutdown(new HubError("network", "websocket error"));
    this.ws.onclose = (ev) => this.shutdown(new HubError("network", `websocket closed (${ev.code})`));
    this.ws.onmessage = (ev) => {
      try {
        this.onMessage(ev.data);
      } catch (e) {
        this.shutdown(e instanceof HubError ? e : new HubError("protocol", "unreadable message from the server", e));
      }
    };

    await handshake;
    // The handshake reply and a Close can arrive in one message: shutdown already ran.
    if (this.ended !== undefined) throw this.ended ?? new HubError("network", "connection closed");
    this.pingTimer = setInterval(() => {
      try {
        this.sendRaw(encodePing());
      } catch {
        // The close handler reports the failure.
      }
    }, PING_MS);
    (this.pingTimer as { unref?: () => void }).unref?.();
  }

  private onMessage(raw: unknown): void {
    let data: Uint8Array = typeof raw === "string" ? new TextEncoder().encode(raw) : new Uint8Array(raw as ArrayBuffer);
    if (this.onHandshake) {
      // Handshake reply is JSON terminated by 0x1e; binary frames may follow in the same message.
      const end = data.indexOf(0x1e);
      if (end < 0) throw new HubError("protocol", "bad handshake reply");
      const text = new TextDecoder().decode(data.subarray(0, end));
      this.opts.onFrame?.("in", text + RECORD_SEPARATOR);
      let reply: { error?: unknown };
      try {
        reply = JSON.parse(text) as typeof reply;
      } catch {
        throw new HubError("protocol", "bad handshake reply");
      }
      if (reply.error) throw new HubError("protocol", "handshake refused");
      const done = this.onHandshake;
      this.onHandshake = undefined;
      done();
      data = data.subarray(end + 1);
      if (data.length === 0) return;
    }
    this.receive(data);
  }

  private receive(chunk: Uint8Array): void {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    const { frames, rest } = splitFrames(merged);
    this.buf = rest.slice();
    for (const payload of frames) {
      if (this.ended !== undefined) return;
      this.opts.onFrame?.("in", payload);
      const msg = decodeHubMessage(payload);
      switch (msg.type) {
        case MessageType.Invocation:
          for (const h of this.handlers) h(msg);
          break;
        case MessageType.Completion: {
          const p = this.pending.get(msg.invocationId);
          this.pending.delete(msg.invocationId);
          if (msg.error !== undefined) p?.reject(new HubError("protocol", `${p.target} failed`));
          else p?.resolve(msg.result);
          break;
        }
        case MessageType.Close:
          this.shutdown(
            msg.error
              ? new HubError("protocol", "server closed the connection with an error")
              : new HubError("network", "server closed the connection"),
          );
          return;
        case MessageType.Ping:
        case "unknown":
          break;
      }
    }
  }

  /** Ends the hub once: settles every pending call and the handshake, stops pings, closes the socket. */
  private shutdown(reason: HubError | null): void {
    if (this.ended !== undefined) return;
    this.ended = reason;
    clearInterval(this.pingTimer);
    const err = reason ?? new HubError("network", "connection closed");
    this.onHandshake?.(err);
    this.onHandshake = undefined;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    if (this.ws && this.ws.readyState <= OPEN) {
      try {
        this.ws.close(1000);
      } catch {
        // already closing
      }
    }
    this.resolveClosed(reason);
  }

  private sendRaw(framed: Uint8Array): void {
    if (this.ended !== undefined || !this.ws || this.ws.readyState !== OPEN) throw new HubError("network", "connection is not open");
    this.opts.onFrame?.("out", splitFrames(framed).frames[0]!);
    this.ws.send(framed as Uint8Array<ArrayBuffer>);
  }

  /** Fire-and-forget hub call (no invocation id). Throws when the connection isn't open. */
  send(target: string, ...args: unknown[]): void {
    this.sendRaw(encodeInvocation(null, target, args));
  }

  invoke<T = unknown>(target: string, ...args: unknown[]): Promise<T> {
    const id = String(this.nextId++);
    const p = new Promise<T>((resolve, reject) => this.pending.set(id, { target, resolve: resolve as (v: unknown) => void, reject }));
    try {
      this.sendRaw(encodeInvocation(id, target, args));
    } catch (e) {
      this.pending.get(id)?.reject(e as Error);
      this.pending.delete(id);
    }
    return p;
  }

  close(): void {
    this.shutdown(null);
  }
}
