import { describe, expect, spyOn, test } from "bun:test";
import { decode, encode } from "@msgpack/msgpack";
import { BlazorHub, decodeHubMessage, encodeInvocation, encodePing, encodeVarint, frame, HubError, splitFrames } from "../server/lib/dpd/msgpack-hub";
import { decodeRenderBatch, EditType, FrameType } from "../server/lib/dpd/render-batch";
import { BlazorDom, byTag, cleanText, find, findAll, parseMarkup } from "../server/lib/dpd/dom";
import publicSession from "./fixtures/dpd/public-session.json";
import session from "./fixtures/dpd/session.json";
import { fakeWebSocket, type FakeServer, type FakeSocket } from "./dpd-fake";

// ---- a tiny RenderBatchWriter, following ASP.NET Core's layout ----------------

type F =
  | { type: "element"; name: string; subtree: number }
  | { type: "text"; text: string }
  | { type: "markup"; html: string }
  | { type: "attr"; name: string; value: string | null; handler?: number }
  | { type: "component"; id: number; subtree: number }
  | { type: "region"; subtree: number };

function buildBatch(b: {
  diffs: { componentId: number; edits: [type: number, sibling: number, refIndex: number, removedAttr?: string][] }[];
  frames: F[];
  disposedComponents?: number[];
  disposedHandlers?: number[];
}): Uint8Array {
  const strings: string[] = [];
  const s = (v: string | null | undefined) => {
    if (v === null || v === undefined) return -1;
    const i = strings.indexOf(v);
    return i >= 0 ? i : strings.push(v) - 1;
  };
  const bytes: number[] = [];
  const i32 = (v: number) => {
    const d = new DataView(new ArrayBuffer(4));
    d.setInt32(0, v, true);
    bytes.push(...new Uint8Array(d.buffer));
  };
  const u64 = (v: number) => {
    const d = new DataView(new ArrayBuffer(8));
    d.setBigUint64(0, BigInt(v), true);
    bytes.push(...new Uint8Array(d.buffer));
  };

  const diffPositions: number[] = [];
  for (const diff of b.diffs) {
    diffPositions.push(bytes.length);
    i32(diff.componentId);
    i32(diff.edits.length);
    for (const [type, sibling, ref, removed] of diff.edits) {
      i32(type);
      i32(sibling);
      i32(ref);
      i32(s(removed));
    }
  }
  const updatedPos = bytes.length;
  i32(b.diffs.length);
  for (const p of diffPositions) i32(p);

  const framesPos = bytes.length;
  i32(b.frames.length);
  for (const f of b.frames) {
    switch (f.type) {
      case "element":
        i32(FrameType.element), i32(f.subtree), i32(s(f.name)), i32(0), i32(0);
        break;
      case "text":
        i32(FrameType.text), i32(s(f.text)), i32(0), i32(0), i32(0);
        break;
      case "markup":
        i32(FrameType.markup), i32(s(f.html)), i32(0), i32(0), i32(0);
        break;
      case "attr":
        i32(FrameType.attribute), i32(s(f.name)), i32(s(f.value)), u64(f.handler ?? 0);
        break;
      case "component":
        i32(FrameType.component), i32(f.subtree), i32(f.id), i32(0), i32(0);
        break;
      case "region":
        i32(FrameType.region), i32(f.subtree), i32(0), i32(0), i32(0);
        break;
    }
  }

  const disposedCompPos = bytes.length;
  i32(b.disposedComponents?.length ?? 0);
  for (const id of b.disposedComponents ?? []) i32(id);
  const disposedHandlerPos = bytes.length;
  i32(b.disposedHandlers?.length ?? 0);
  for (const id of b.disposedHandlers ?? []) u64(id);

  const stringPositions: number[] = [];
  for (const str of strings) {
    stringPositions.push(bytes.length);
    const utf8 = new TextEncoder().encode(str);
    bytes.push(...encodeVarint(utf8.length), ...utf8);
  }
  const stringTablePos = bytes.length;
  for (const p of stringPositions) i32(p);

  i32(updatedPos), i32(framesPos), i32(disposedCompPos), i32(disposedHandlerPos), i32(stringTablePos);
  return Uint8Array.from(bytes);
}

// ---- framing -------------------------------------------------------------------

describe("varint framing", () => {
  test("encodes 7-bit little-endian groups", () => {
    expect([...encodeVarint(0)]).toEqual([0]);
    expect([...encodeVarint(127)]).toEqual([0x7f]);
    expect([...encodeVarint(128)]).toEqual([0x80, 0x01]);
    expect([...encodeVarint(300)]).toEqual([0xac, 0x02]);
    expect([...encodeVarint(2 ** 21)]).toEqual([0x80, 0x80, 0x80, 0x01]);
  });

  test("splits concatenated frames and keeps an incomplete tail", () => {
    const big = new Uint8Array(200).fill(7);
    const a = frame(Uint8Array.of(1, 2, 3));
    const b = frame(big);
    const all = new Uint8Array([...a, ...b, ...b.subarray(0, 50)]);
    const { frames, rest } = splitFrames(all);
    expect(frames.map((f) => f.length)).toEqual([3, 200]);
    expect([...frames[0]!]).toEqual([1, 2, 3]);
    expect(rest.length).toBe(50);
    // A lone partial varint is also kept for later.
    expect(splitFrames(Uint8Array.of(0x80)).rest.length).toBe(1);
  });
});

describe("hub messages", () => {
  test("invocation is [1, headers, id, target, args, streamIds]", () => {
    const { frames } = splitFrames(encodeInvocation(null, "OnRenderCompleted", [2, null]));
    expect(decode(frames[0]!)).toEqual([1, {}, null, "OnRenderCompleted", [2, null], []]);
  });

  test("decodes server invocations, completions, ping and close", () => {
    expect(decodeHubMessage(encode([1, {}, null, "JS.RenderBatch", [2, Uint8Array.of(1)]]))).toEqual({
      type: 1,
      invocationId: null,
      target: "JS.RenderBatch",
      args: [2, Uint8Array.of(1)],
    });
    expect(decodeHubMessage(encode([3, {}, "0", 3, "circuit"]))).toEqual({ type: 3, invocationId: "0", result: "circuit" });
    expect(decodeHubMessage(encode([3, {}, "1", 1, "boom"]))).toEqual({ type: 3, invocationId: "1", error: "boom" });
    expect(decodeHubMessage(encode([3, {}, "2", 2]))).toEqual({ type: 3, invocationId: "2", result: undefined });
    expect(decodeHubMessage(splitFrames(encodePing()).frames[0]!)).toEqual({ type: 6 });
    expect(decodeHubMessage(encode([7, "bye", false]))).toEqual({ type: 7, error: "bye", allowReconnect: false });
    expect(decodeHubMessage(encode([2, {}, "1", "item"]))).toEqual({ type: "unknown", messageType: 2, raw: [2, {}, "1", "item"] });
  });

  test("rejects malformed messages", () => {
    expect(() => decodeHubMessage(encode([1, {}, null, 42, []]))).toThrow();
    expect(() => decodeHubMessage(encode([3, {}, 7, 2]))).toThrow();
    expect(() => decodeHubMessage(encode({ type: 1 }))).toThrow();
  });
});

// ---- render batch ------------------------------------------------------------------

describe("render batch decoder", () => {
  const initial = buildBatch({
    diffs: [{ componentId: 0, edits: [[EditType.prependFrame, 0, 0], [EditType.prependFrame, 1, 6]] }],
    frames: [
      { type: "element", name: "div", subtree: 6 }, // 0
      { type: "attr", name: "class", value: "row" }, // 1
      { type: "attr", name: "onclick", value: null, handler: 2 ** 40 }, // 2
      { type: "text", text: "Kennismeting 1" }, // 3
      { type: "markup", html: "<th>Analyseren</th><th>Manage &amp; Control</th>" }, // 4
      { type: "component", id: 5, subtree: 1 }, // 5
      { type: "text", text: "ü-tail" }, // 6
    ],
    disposedComponents: [3],
    disposedHandlers: [9],
  });

  test("reads diffs, frames, disposed ids and strings", () => {
    const batch = decodeRenderBatch(initial);
    expect(batch.updatedComponents).toEqual([
      {
        componentId: 0,
        edits: [
          { type: EditType.prependFrame, siblingIndex: 0, referenceFrameIndex: 0, removedAttributeName: null },
          { type: EditType.prependFrame, siblingIndex: 1, referenceFrameIndex: 6, removedAttributeName: null },
        ],
      },
    ]);
    expect(batch.referenceFrames[0]).toEqual({ type: FrameType.element, subtreeLength: 6, elementName: "div" });
    expect(batch.referenceFrames[2]).toEqual({ type: FrameType.attribute, attributeName: "onclick", attributeValue: null, attributeEventHandlerId: 2 ** 40 });
    expect(batch.referenceFrames[5]).toEqual({ type: FrameType.component, subtreeLength: 1, componentId: 5 });
    expect(batch.referenceFrames[6]).toEqual({ type: FrameType.text, textContent: "ü-tail" });
    expect(batch.disposedComponentIds).toEqual([3]);
    expect(batch.disposedEventHandlerIds).toEqual([9]);
  });

  test("rejects truncated data", () => {
    expect(() => decodeRenderBatch(initial.subarray(0, 30))).toThrow();
  });

  test("applies to the logical DOM, then later edits update it", () => {
    const dom = new BlazorDom();
    dom.attachRootComponent(0);
    dom.applyBatch(decodeRenderBatch(initial));
    const div = find(dom.root, (n) => n.tag === "div")!;
    expect(div.attrs).toEqual({ class: "row" });
    expect(div.handlers).toEqual({ click: 2 ** 40 });
    expect(div.owner).toBe(0);
    expect(byTag(div, "th").map(cleanText)).toEqual(["Analyseren", "Manage & Control"]);
    expect(div.children.map((c) => c.component ?? c.text ?? c.markup)).toEqual(["Kennismeting 1", "<th>Analyseren</th><th>Manage &amp; Control</th>", 5]);

    // Child component 5 renders into its container; component 0 then edits its own tree.
    const update = buildBatch({
      diffs: [
        { componentId: 5, edits: [[EditType.prependFrame, 0, 0]] },
        {
          componentId: 0,
          edits: [
            [EditType.setAttribute, 0, 1],
            [EditType.removeAttribute, 0, 0, "onclick"],
            [EditType.stepIn, 0, 0],
            [EditType.updateText, 0, 2],
            [EditType.permutationListEntry, 0, 1],
            [EditType.permutationListEntry, 1, 0],
            [EditType.permutationListEnd, 0, 0],
            [EditType.stepOut, 0, 0],
            [EditType.removeFrame, 1, 0],
          ],
        },
      ],
      frames: [
        { type: "text", text: "child" },
        { type: "attr", name: "style", value: "cursor:pointer" },
        { type: "text", text: "Kennismeting 2" },
      ],
    });
    dom.applyBatch(decodeRenderBatch(update));
    expect(div.attrs).toEqual({ class: "row", style: "cursor:pointer" });
    expect(div.handlers).toEqual({});
    expect(div.children[0]!.markup).toBeDefined();
    expect(div.children[1]!.text).toBe("Kennismeting 2");
    expect(cleanText(div)).toBe("AnalyserenManage & ControlKennismeting 2child");
    expect(dom.root.children[0]!.children.length).toBe(1); // trailing "ü-tail" removed
  });
});

describe("markup parsing", () => {
  test("nests elements, keeps attributes, decodes entities and handles void tags", () => {
    const [p] = parseMarkup('<p class="a">x &amp; <b>y</b><br>z<!-- c --></p>');
    expect(p!.tag).toBe("p");
    expect(p!.attrs).toEqual({ class: "a" });
    expect(p!.children.map((c) => c.tag ?? c.text)).toEqual(["x & ", "b", "br", "z"]);
  });
});

// ---- recorded sessions, replayed offline --------------------------------------------

function replay(rec: { frames: { kind: string; base64: string }[] }): BlazorDom {
  const dom = new BlazorDom();
  for (const f of rec.frames) {
    if (f.kind !== "binary") continue;
    const m = decodeHubMessage(new Uint8Array(Buffer.from(f.base64, "base64")));
    if (m.type !== 1) continue;
    if (m.target === "JS.AttachComponent") dom.attachRootComponent(m.args[0] as number);
    if (m.target === "JS.RenderBatch") dom.applyBatch(decodeRenderBatch(m.args[1] as Uint8Array));
  }
  return dom;
}

describe("recorded DPD sessions", () => {
  test("public login page: decoded DOM matches the prerendered page", () => {
    const dom = replay(publicSession);
    expect(cleanText(find(dom.root, (n) => n.tag === "h1")!)).toBe("Datapuntendashboard");
    const email = find(dom.root, (n) => n.tag === "input" && n.attrs.id === "email")!;
    expect(email.attrs.name).toBe("Model.Email");
    expect(email.handlers.change).toBeGreaterThan(0);
  });

  test("authenticated session: semester change and row clicks produce the full table", () => {
    const dom = replay(session);
    const select = find(dom.root, (n) => n.tag === "select")!;
    expect(select.attrs.value).toBe("21");
    const table = byTag(dom.root, "table")[0]!;
    expect(byTag(byTag(table, "thead")[0]!, "th").map(cleanText)).toEqual([
      "Datapunten / Leerdoelen",
      "Analyseren",
      "Adviseren",
      "Ontwerpen",
      "Realiseren",
      "Manage & Control",
    ]);
    const rows = byTag(table, "tr").map((tr) => byTag(tr, "td").map(cleanText));
    const km = rows.filter((r) => /^▼ Kennismeting \d+$/.test(r[0] ?? "")).map((r) => r[0]);
    expect(km).toEqual(["▼ Kennismeting 1", "▼ Kennismeting 2", "▼ Kennismeting 3", "▼ Kennismeting 4"]);
    const km4 = rows.findIndex((r) => r[0] === "▼ Kennismeting 4");
    expect(rows.slice(km4 + 1, km4 + 4).map((r) => r[0])).toEqual(["↳ Gebruikersinteractie", "↳ Software", "↳ Organisatieprocessen"]);
    expect(rows[km4 + 1]![1]).toBe("6 (9)");
    expect(findAll(table, (n) => n.tag === "tr" && cleanText(n).startsWith("↳")).length).toBe(11);
  });
});

// ---- BlazorHub connection handling, against a fake socket ---------------------------

const negotiate = (async () =>
  Response.json({ connectionToken: "t", availableTransports: [{ transport: "WebSockets" }] })) as unknown as typeof fetch;

function hubWith(server: FakeServer) {
  const ws = fakeWebSocket(server);
  const hub = new BlazorHub({ origin: "https://dpd.example", userAgent: "test", fetch: negotiate, WebSocket: ws.WebSocket });
  return { hub, sockets: ws.sockets };
}

/** Answers the handshake, then hands every client frame to `onFrame`. */
const server = (onFrame: (ws: FakeSocket, msg: unknown[]) => void = () => {}, handshake = "{}\u001e"): FakeServer => ({
  onMessage(ws, data) {
    if (typeof data === "string") return ws.deliver(handshake);
    for (const p of splitFrames(data).frames) onFrame(ws, decode(p) as unknown[]);
  },
});

async function rejection(p: Promise<unknown>): Promise<HubError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(HubError);
    return e as HubError;
  }
  throw new Error("expected a rejection");
}

describe("BlazorHub", () => {
  test("invoke resolves with the completion result", async () => {
    const { hub } = hubWith(server((ws, m) => ws.deliver(frame(encode([3, {}, m[2], 3, "ok"])))));
    await hub.connect();
    expect(await hub.invoke("StartCircuit")).toBe("ok");
    hub.close();
    expect(await hub.closed).toBeNull();
  });

  test("a bad handshake reply rejects connect and closes the socket", async () => {
    for (const reply of ["not json\u001e", '{"error":"nope"}\u001e', "no separator"]) {
      const { hub, sockets } = hubWith(server(undefined, reply));
      expect((await rejection(hub.connect())).reason).toBe("protocol");
      expect(sockets[0]!.readyState).toBe(3);
    }
  });

  test("a WebSocket constructor that throws rejects connect, with no unhandled rejection later", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const Throwing = function () {
        throw new Error("no sockets today");
      } as unknown as typeof WebSocket;
      const hub = new BlazorHub({ origin: "https://dpd.example", userAgent: "test", fetch: negotiate, WebSocket: Throwing });
      expect((await rejection(hub.connect())).reason).toBe("network");
      hub.close();
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a handshake reply and a Close in one message reject connect and start no ping timer", async () => {
    const both = (ws: FakeSocket) => {
      const hello = new TextEncoder().encode("{}\u001e");
      const close = frame(encode([7, "Connection closed with an error.", false]));
      const msg = new Uint8Array(hello.length + close.length);
      msg.set(hello, 0);
      msg.set(close, hello.length);
      ws.deliver(msg);
    };
    const { hub } = hubWith({ onMessage: (ws, data) => typeof data === "string" && both(ws) });
    const intervals = spyOn(globalThis, "setInterval");
    try {
      expect((await rejection(hub.connect())).reason).toBe("protocol");
      expect(intervals).not.toHaveBeenCalled();
    } finally {
      intervals.mockRestore();
    }
  });

  test("a socket that closes before the handshake rejects connect", async () => {
    const { hub } = hubWith({ onOpen: (ws) => ws.serverClose(1006), onMessage() {} });
    expect((await rejection(hub.connect())).reason).toBe("network");
  });

  test("an undecodable frame rejects pending calls and closes the socket", async () => {
    const { hub, sockets } = hubWith(server((ws) => ws.deliver(frame(Uint8Array.of(0xc1)))));
    await hub.connect();
    expect((await rejection(hub.invoke("StartCircuit"))).reason).toBe("protocol");
    expect(sockets[0]!.readyState).toBe(3);
    expect((await hub.closed)?.reason).toBe("protocol");
  });

  test("a throwing invocation handler fails the hub", async () => {
    const { hub, sockets } = hubWith(server((ws) => ws.deliver(frame(encode([1, {}, null, "JS.RenderBatch", [2, Uint8Array.of(0)], []])))));
    hub.onInvocation(() => {
      throw new Error("bad batch");
    });
    await hub.connect();
    const err = await rejection(hub.invoke("StartCircuit"));
    // A fixed label; the handler's own error is only the cause.
    expect(err.message).toBe("unreadable message from the server");
    expect((err.cause as Error).message).toBe("bad batch");
    expect(sockets[0]!.readyState).toBe(3);
  });

  test("a server Close with an error is a protocol failure; without one a network failure", async () => {
    const a = hubWith(server((ws) => ws.deliver(frame(encode([7, "Connection closed with an error.", false])))));
    await a.hub.connect();
    expect((await rejection(a.hub.invoke("StartCircuit"))).reason).toBe("protocol");

    const b = hubWith(server((ws) => ws.deliver(frame(encode([7, null, false])))));
    await b.hub.connect();
    expect((await rejection(b.hub.invoke("StartCircuit"))).reason).toBe("network");
  });

  test("pending calls settle when the socket closes or the hub is closed", async () => {
    const a = hubWith(server((ws) => ws.serverClose(1011)));
    await a.hub.connect();
    expect((await rejection(a.hub.invoke("StartCircuit"))).reason).toBe("network");

    const b = hubWith(server());
    await b.hub.connect();
    const pending = b.hub.invoke("StartCircuit");
    b.hub.close();
    await rejection(pending);
  });

  test("sending on a socket that isn't open throws instead of dropping", async () => {
    const { hub } = hubWith(server());
    expect(() => hub.send("OnRenderCompleted", 2, null)).toThrow(HubError);
    await hub.connect();
    hub.close();
    expect(() => hub.send("OnRenderCompleted", 2, null)).toThrow(HubError);
    await rejection(hub.invoke("StartCircuit"));
  });

  test("aborting the signal closes the hub", async () => {
    const abort = new AbortController();
    const ws = fakeWebSocket(server());
    const hub = new BlazorHub({ origin: "https://dpd.example", userAgent: "test", fetch: negotiate, WebSocket: ws.WebSocket, signal: abort.signal });
    await hub.connect();
    const pending = hub.invoke("StartCircuit");
    abort.abort();
    expect((await rejection(pending)).reason).toBe("network");
    expect(ws.sockets[0]!.readyState).toBe(3);
  });
});
