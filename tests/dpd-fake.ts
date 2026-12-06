// Offline stand-ins for DPD: a fake WebSocket class and a server that replays a
// recorded Blazor session (tests/fixtures/dpd/*.json) in step with the client.
import { decode } from "@msgpack/msgpack";
import { frame, splitFrames } from "../server/lib/dpd/msgpack-hub";

export interface RecordedFrame {
  dir: string;
  kind: string;
  target?: string;
  base64: string;
}

export interface FakeServer {
  onOpen?(ws: FakeSocket): void;
  onMessage(ws: FakeSocket, data: string | Uint8Array): void;
}

export class FakeSocket {
  readyState = 0;
  binaryType = "blob";
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  sent: (string | Uint8Array)[] = [];
  closedByClient = false;

  constructor(
    readonly url: string,
    readonly options: { headers?: Record<string, string> } | undefined,
    private server: FakeServer,
  ) {
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.({});
      server.onOpen?.(this);
    }, 0);
  }

  send(data: string | Uint8Array): void {
    if (this.readyState !== 1) throw new Error("FakeSocket: send while not open");
    const copy = typeof data === "string" ? data : new Uint8Array(data);
    this.sent.push(copy);
    this.server.onMessage(this, copy);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= 2) return;
    this.closedByClient = true;
    this.finish(code, reason);
  }

  /** Server side: deliver one WebSocket message (asynchronously, in order). */
  deliver(data: string | Uint8Array): void {
    const payload = typeof data === "string" ? data : data.slice().buffer;
    this.queue.push(() => {
      if (this.readyState === 1) this.onmessage?.({ data: payload });
    });
    this.pump();
  }

  /** Server side: close the connection. */
  serverClose(code = 1011, reason = ""): void {
    this.queue.push(() => this.finish(code, reason));
    this.pump();
  }

  private queue: (() => void)[] = [];
  private pumping = false;
  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    setTimeout(() => {
      this.pumping = false;
      const next = this.queue.shift();
      next?.();
      if (this.queue.length) this.pump();
    }, 0);
  }

  private finish(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    setTimeout(() => this.onclose?.({ code, reason }), 0);
  }
}

/** A WebSocket constructor bound to `server`; `sockets` collects every instance. */
export function fakeWebSocket(server: FakeServer): { WebSocket: typeof WebSocket; sockets: FakeSocket[] } {
  const sockets: FakeSocket[] = [];
  const Ctor = function (url: string, options?: { headers?: Record<string, string> }) {
    const s = new FakeSocket(url, options, server);
    sockets.push(s);
    return s;
  };
  return { WebSocket: Ctor as unknown as typeof WebSocket, sockets };
}

const CLIENT_ACTIONS = new Set(["StartCircuit", "UpdateRootComponents", "BeginInvokeDotNetFromJS"]);

function outTarget(f: RecordedFrame): string | undefined {
  if (f.kind !== "binary") return undefined;
  const arr = decode(Buffer.from(f.base64, "base64")) as unknown[];
  return arr[0] === 1 ? (arr[3] as string) : undefined;
}

/**
 * Replays a recording: after each client action (handshake, StartCircuit,
 * UpdateRootComponents, an event) it sends the recorded server frames up to the
 * next client action. Client actions are checked against the recording; replies
 * (acks, interop results) are collected in `replies`.
 */
export class ReplayServer implements FakeServer {
  readonly actions: { target: string; args: unknown[] }[] = [];
  readonly replies: { target: string; args: unknown[] }[] = [];
  readonly mismatches: string[] = [];
  private steps: { expect: RecordedFrame; reply: RecordedFrame[] }[] = [];
  private step = 0;

  constructor(recording: { frames: RecordedFrame[] }) {
    for (const f of recording.frames) {
      if (f.dir === "out" && (f.kind === "text" || CLIENT_ACTIONS.has(outTarget(f) ?? ""))) this.steps.push({ expect: f, reply: [] });
      else if (f.dir === "in") this.steps.at(-1)?.reply.push(f);
    }
  }

  onMessage(ws: FakeSocket, data: string | Uint8Array): void {
    if (typeof data === "string") return this.advance(ws, data, undefined);
    for (const payload of splitFrames(data).frames) {
      const arr = decode(payload) as unknown[];
      if (arr[0] !== 1) continue; // pings
      const msg = { target: arr[3] as string, args: arr[4] as unknown[] };
      if (CLIENT_ACTIONS.has(msg.target)) {
        this.actions.push(msg);
        this.advance(ws, undefined, msg);
      } else this.replies.push(msg);
    }
  }

  private advance(ws: FakeSocket, text: string | undefined, msg: { target: string; args: unknown[] } | undefined): void {
    const step = this.steps[this.step++];
    if (!step) {
      this.mismatches.push(`unexpected client action ${msg?.target ?? "text"}`);
      return;
    }
    const expected = Buffer.from(step.expect.base64, "base64");
    if (text !== undefined) {
      if (step.expect.kind !== "text" || expected.toString() !== text) this.mismatches.push(`handshake differs: ${text}`);
    } else {
      const rec = decode(expected) as unknown[];
      if (JSON.stringify(normalise(rec[4])) !== JSON.stringify(normalise(msg!.args)))
        this.mismatches.push(`${msg!.target} differs:\n  sent     ${JSON.stringify(msg!.args)}\n  recorded ${JSON.stringify(rec[4])}`);
    }
    for (const f of step.reply) {
      const bytes = new Uint8Array(Buffer.from(f.base64, "base64"));
      ws.deliver(f.kind === "text" ? new TextDecoder().decode(bytes) : frame(bytes));
    }
  }
}

/** JSON strings inside args are compared by value, so key order doesn't matter. */
function normalise(v: unknown): unknown {
  if (typeof v === "string" && /^[[{]/.test(v)) {
    try {
      return sortKeys(JSON.parse(v));
    } catch {
      return v;
    }
  }
  if (Array.isArray(v)) return v.map(normalise);
  return v;
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
  return v;
}

/** The start page for a recording: its marker (from UpdateRootComponents) and state. */
export function startPageFor(recording: { frames: RecordedFrame[] }): string {
  const f = recording.frames.find((x) => x.dir === "out" && outTarget(x) === "UpdateRootComponents")!;
  const args = (decode(Buffer.from(f.base64, "base64")) as unknown[])[4] as [string, string];
  const { uniqueId: _, ...marker } = (JSON.parse(args[0]) as { operations: { marker: Record<string, unknown> }[] }).operations[0]!.marker;
  return [
    "<!DOCTYPE html><html><body>",
    `<!--Blazor:${JSON.stringify(marker)}-->`,
    "<h1>Overzicht resultaten</h1><p>Initializing...</p>",
    `<!--Blazor:${JSON.stringify({ prerenderId: marker.prerenderId })}-->`,
    "</body></html>",
    `<!--Blazor-Server-Component-State:${args[1]}-->`,
  ].join("\n");
}
