// Records a DPD Blazor Server session frame by frame (Task 16 spike).
//
//   bun scripts/dpd/record.ts --out <frames.json> [--public] [--probe-email]
//       [--link-file <path>] [--cookie-jar <netscape jar>] [--html <dom.html>] [--logout]
//
// The magic link comes from $DPD_LINK or --link-file, never from argv text,
// and is never printed. Cookies are never printed or written to the recording.
import { readFileSync, writeFileSync } from "node:fs";
import { decode } from "@msgpack/msgpack";
import { BlazorHub } from "../../server/lib/dpd/msgpack-hub";
import { decodeRenderBatch } from "../../server/lib/dpd/render-batch";
import { BlazorDom, cleanText, find, findAll, toHtml, type DomNode } from "../../server/lib/dpd/dom";

const ORIGIN = "https://dpd.hbo-ict.org";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name: string) => argv.includes(name);
const out = opt("--out");
if (!out) {
  console.error("usage: record.ts --out <frames.json> [--public] [--probe-email] [--link-file f] [--cookie-jar f] [--html f] [--logout]");
  process.exit(2);
}
const linkFile = opt("--link-file");
const link = (linkFile ? readFileSync(linkFile, "utf8") : (process.env.DPD_LINK ?? "")).trim();

// ---- cookie jar (in memory) ----------------------------------------------------
const jar = new Map<string, string>();
const jarFile = opt("--cookie-jar");
if (jarFile) {
  for (const line of readFileSync(jarFile, "utf8").split("\n")) {
    const l = line.startsWith("#HttpOnly_") ? line.slice("#HttpOnly_".length) : line;
    if (!l || l.startsWith("#")) continue;
    const parts = l.split("\t");
    if (parts.length >= 7 && parts[0]!.includes("dpd.hbo-ict.org")) jar.set(parts[5]!, parts[6]!.trim());
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
function absorb(res: Response) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const eq = pair!.indexOf("=");
    const name = pair!.slice(0, eq).trim();
    const value = pair!.slice(eq + 1).trim();
    if (/expires=Thu, 01 Jan 1970/i.test(c) || value === "") jar.delete(name);
    else jar.set(name, value);
  }
}
async function get(url: string): Promise<Response> {
  const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, Cookie: cookieHeader() } });
  absorb(res);
  return res;
}

// ---- recording ------------------------------------------------------------------
const t0 = Date.now();
const frames: { t: number; dir: "in" | "out"; kind: "text" | "binary"; type?: number; target?: string; base64: string }[] = [];
let lastIn = Date.now();
function log(dir: "in" | "out", payload: Uint8Array | string) {
  if (dir === "in") lastIn = Date.now();
  if (typeof payload === "string") {
    frames.push({ t: Date.now() - t0, dir, kind: "text", base64: Buffer.from(payload).toString("base64") });
    return;
  }
  // Peek the message type and target for readability; the payload is authoritative.
  let type: number | undefined;
  let target: string | undefined;
  try {
    const arr = decode(payload) as unknown[];
    type = arr[0] as number;
    if (type === 1) target = arr[3] as string;
  } catch {}
  frames.push({ t: Date.now() - t0, dir, kind: "binary", type, target, base64: Buffer.from(payload).toString("base64") });
}
function save() {
  writeFileSync(out!, JSON.stringify({ origin: ORIGIN, recordedAt: new Date(t0).toISOString(), frames }, null, 1));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function idle(quietMs = 1500, maxMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (Date.now() - Math.max(lastIn, start) >= quietMs && !pendingBatches) return;
    await sleep(100);
  }
}
async function waitFor<T>(fn: () => T | undefined, maxMs = 15000): Promise<T | undefined> {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const v = fn();
    if (v) return v;
    await sleep(100);
  }
  return undefined;
}

// ---- flow -----------------------------------------------------------------------
async function main() {
  // Step 1: magic link → ap-auth cookie.
  if (link) {
    const res = await get(link);
    console.log(`magic link: HTTP ${res.status}, ap-auth cookie ${jar.has("ap-auth") ? "set" : "MISSING"}`);
  }
  if (!flag("--public") && !jar.has("ap-auth")) console.log("warning: no ap-auth cookie; DPD will redirect to the login page");

  // Step 2: page with prerendered component markers.
  const pagePath = flag("--public") ? "/auth/login?ReturnUrl=%2F" : "/";
  const page = await get(ORIGIN + pagePath);
  console.log(`GET ${flag("--public") ? "login page" : "/"}: HTTP ${page.status}`);
  if (page.status !== 200) throw new Error(`page status ${page.status} (expired session?)`);
  const html = await page.text();
  const markers = [...html.matchAll(/<!--Blazor:(\{[^]*?\})-->/g)]
    .map((m) => JSON.parse(m[1]!) as Record<string, unknown>)
    .filter((m) => m.type === "server")
    .sort((a, b) => (a.sequence as number) - (b.sequence as number));
  const state = /<!--Blazor-Server-Component-State:([A-Za-z0-9+/=]+)-->/.exec(html)?.[1] ?? "";
  console.log(`server component markers: ${markers.length}, persisted state: ${state ? "present" : "absent"}`);
  if (markers.length === 0) throw new Error("no interactive server components on the page");
  const prerenderedH1 = /<h1>([^<]*)<\/h1>/.exec(html)?.[1]?.replace(/\s+/g, " ").trim();

  // Step 3: negotiate + WebSocket + handshake.
  const hub = new BlazorHub({ origin: ORIGIN, cookie: cookieHeader(), userAgent: UA, onFrame: log });
  const dom = new BlazorDom();
  let dotNetObjectId: number | undefined;
  let callId = 1;

  // Steps 4–5: interop replies, render batches + acks.
  hub.onInvocation((m) => {
    try {
      handle(m.target, m.args);
    } catch (e) {
      console.error(`error handling ${m.target}: ${(e as Error).message}`);
    }
  });
  function handle(target: string, args: unknown[]) {
    switch (target) {
      case "JS.AttachComponent":
        dom.attachRootComponent(args[0] as number);
        break;
      case "JS.BeginInvokeJS": {
        const [asyncHandle, identifier, argsJson] = args as [number, string, string];
        console.log(`  JS call: ${identifier}`);
        if (identifier.endsWith("attachWebRendererInterop")) {
          const parsed = JSON.parse(argsJson) as unknown[];
          const ref = parsed.find((a) => a && typeof a === "object" && "__dotNetObject" in (a as object)) as { __dotNetObject: number } | undefined;
          dotNetObjectId = ref?.__dotNetObject;
        }
        if (asyncHandle) hub.send("EndInvokeJSFromDotNet", asyncHandle, true, JSON.stringify([asyncHandle, true, null]));
        break;
      }
      case "JS.RenderBatch": {
        const [batchId, data] = args as [number, Uint8Array];
        pendingBatches++;
        try {
          dom.applyBatch(decodeRenderBatch(data));
          hub.send("OnRenderCompleted", batchId, null);
        } catch (e) {
          hub.send("OnRenderCompleted", batchId, String(e));
          throw e;
        } finally {
          pendingBatches--;
          renderedBatches++;
        }
        break;
      }
      case "JS.EndInvokeDotNet":
        console.log(`  .NET call completed: ${(args[0] as string).slice(0, 120)}`);
        break;
      default:
        console.log(`  server → ${target}`);
    }
  }

  await hub.connect();
  console.log("websocket handshake ok");
  const circuitId = await hub.invoke<string>("StartCircuit", `${ORIGIN}/`, ORIGIN + pagePath, "[]", state);
  console.log(`StartCircuit: ${circuitId ? "circuit id received" : "FAILED (null)"}`);
  if (!circuitId) throw new Error("StartCircuit returned null");
  const operations = markers.map((m, i) => ({ type: "add", ssrComponentId: i + 1, marker: { ...m, uniqueId: i } }));
  hub.send("UpdateRootComponents", JSON.stringify({ batchId: 1, operations }), state);

  await waitFor(() => renderedBatches > 0 || undefined);
  await idle();
  console.log(`render batches applied: ${renderedBatches}`);

  function dispatch(el: DomNode, eventName: string, eventArgs: object, fieldValue?: string) {
    const handlerId = el.handlers[eventName];
    if (!handlerId) throw new Error(`no ${eventName} handler`);
    if (dotNetObjectId === undefined) throw new Error("no renderer interop object (attachWebRendererInterop not seen)");
    const descriptor = {
      eventHandlerId: handlerId,
      eventName,
      eventFieldInfo: fieldValue === undefined ? null : { componentId: el.owner, fieldValue },
    };
    hub.send("BeginInvokeDotNetFromJS", String(callId++), null, "DispatchEventAsync", dotNetObjectId, JSON.stringify([descriptor, eventArgs]));
  }
  const clickArgs = { type: "click", detail: 1, screenX: 0, screenY: 0, clientX: 0, clientY: 0, offsetX: 0, offsetY: 0, pageX: 0, pageY: 0, movementX: 0, movementY: 0, button: 0, buttons: 0, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };

  if (flag("--public")) {
    const h1 = find(dom.root, (n) => n.tag === "h1");
    console.log(`decoded <h1>: ${JSON.stringify(h1 && cleanText(h1))} | prerendered: ${JSON.stringify(prerenderedH1)} | match: ${!!h1 && cleanText(h1) === prerenderedH1}`);
    const email = find(dom.root, (n) => n.tag === "input" && n.attrs.id === "email");
    console.log(`decoded email input: ${email ? `attrs ${Object.keys(email.attrs).join(",")}; handlers ${JSON.stringify(email.handlers)}` : "not found"}`);
    if (flag("--probe-email") && email) {
      const ev = email.handlers.change ? "change" : email.handlers.input ? "input" : undefined;
      if (ev) {
        const before = renderedBatches;
        dispatch(email, ev, { value: "probe@example.invalid" }, "probe@example.invalid");
        await idle(1500, 8000);
        const after = find(dom.root, (n) => n.tag === "input" && n.attrs.id === "email");
        console.log(`event '${ev}' dispatched; batches since: ${renderedBatches - before}; email value attr now: ${JSON.stringify(after?.attrs.value)}`);
      } else console.log("email input has no change/input handler; event dispatch not probed");
    }
  } else {
    // Step 6: semester select → newest non-zero option.
    const select = await waitFor(() => find(dom.root, (n) => n.tag === "select" && !!n.handlers.change));
    if (!select) console.log("no <select> with a change handler found");
    else {
      const options = findAll(select, (n) => n.tag === "option").map((o) => ({ value: o.attrs.value ?? "", label: cleanText(o) }));
      console.log(`semester options: ${options.map((o) => `${o.value}=${o.label}`).join(" | ")}`);
      const newest = options.filter((o) => /^\d+$/.test(o.value) && o.value !== "0").sort((a, b) => Number(b.value) - Number(a.value))[0];
      if (newest) {
        dispatch(select, "change", { value: newest.value }, newest.value);
        console.log(`change → ${newest.value}`);
        await waitFor(() => find(dom.root, (n) => n.tag === "table") ?? undefined);
        await idle(2000, 20000);
      }
    }
    // Step 7: click each "Kennismeting N" row.
    const firstCell = (tr: DomNode) => {
      const td = find(tr, (n) => n.tag === "td");
      return td ? cleanText(td) : "";
    };
    const kmRows = () => findAll(dom.root, (n) => n.tag === "tr" && /^[►▼]?\s*Kennismeting \d+$/.test(firstCell(n)));
    const clicked = new Set<string>();
    for (;;) {
      // Only collapsed rows (►); clicking an expanded one (▼) would collapse it.
      const row = kmRows().find((r) => firstCell(r).startsWith("►") && !clicked.has(firstCell(r).slice(1).trim()));
      if (!row) break;
      const label = firstCell(row).slice(1).trim();
      clicked.add(label);
      const target = row.handlers.click ? row : find(row, (n) => !!n.handlers.click);
      if (!target) {
        console.log(`row "${label}": no click handler`);
        continue;
      }
      dispatch(target, "click", clickArgs);
      await idle(1500, 10000);
      console.log(`clicked "${label}"`);
    }
    const subjects = findAll(dom.root, (n) => n.tag === "tr" && cleanText(n).startsWith("↳"));
    console.log(`KM rows: ${kmRows().length}, subject rows: ${subjects.length}`);
  }

  const htmlOut = opt("--html");
  if (htmlOut) writeFileSync(htmlOut, toHtml(dom.root));

  // Step 9.
  hub.close();
  await Promise.race([hub.closed, sleep(3000)]);
  if (flag("--logout")) {
    const res = await get(`${ORIGIN}/auth/logout`);
    console.log(`logout: HTTP ${res.status}`);
  }
}

let pendingBatches = 0;
let renderedBatches = 0;
try {
  await main();
} catch (e) {
  console.error(`failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  save();
  console.log(`frames recorded: ${frames.length} → ${out}`);
}
