// Re-records a DPD session frame by frame, through the real client
// (server/lib/dpd fetchDpdResults), so recording and production can't drift.
//
//   DPD_LINK=<magic link> bun scripts/dpd/record.ts --out <frames.json> [--html <dom.html>]
//   bun scripts/dpd/record.ts --out <frames.json> --link-file <file> [--html <dom.html>]
//   bun scripts/dpd/record.ts --out <frames.json> --login-email <address> [--html <dom.html>]
//
// --login-email records the login page instead: it submits the form, so DPD mails a
// link to that address if it knows it. Use a reserved address (…@example.com) for fixtures.
//
// Name the files <name>.dpd-recording.json / .dpd-recording.html, or keep them
// in scripts/dpd/: .gitignore keeps those out of commits.
//
// The magic link comes from $DPD_LINK or --link-file, never from argv text,
// and is never printed. Only counts and the error kind are printed.
//
// The output is RAW: it holds the circuit id, the persisted component state and
// descriptors, and the student's name and number inside render batches. Redact
// it before it goes anywhere near the repo (see the DPD protocol notes).
import { readFileSync, writeFileSync } from "node:fs";
import { decode } from "@msgpack/msgpack";
import { BlazorDom, toHtml } from "../../server/lib/dpd/dom";
import { DpdError, fetchDpdResults, requestDpdLink } from "../../server/lib/dpd/index";
import { decodeHubMessage } from "../../server/lib/dpd/msgpack-hub";
import { decodeRenderBatch } from "../../server/lib/dpd/render-batch";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const out = opt("--out");
if (!out) {
  console.error("usage: record.ts --out <frames.json> [--link-file <file>] [--html <dom.html>]  (or set DPD_LINK)");
  process.exit(2);
}
const loginEmail = opt("--login-email");
const linkFile = opt("--link-file");
const link = (linkFile ? readFileSync(linkFile, "utf8") : (process.env.DPD_LINK ?? "")).trim();
if (!link && !loginEmail) {
  console.error("no link: set DPD_LINK or pass --link-file (or record the login page with --login-email)");
  process.exit(2);
}

type Recorded = { t: number; dir: "in" | "out"; kind: "text" | "binary"; type?: number; target?: string; base64: string };
const t0 = Date.now();
const frames: Recorded[] = [];

function log(dir: "in" | "out", payload: Uint8Array | string): void {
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

/** The final DOM, rebuilt offline from the recorded render batches. */
function replayDom(): BlazorDom {
  const dom = new BlazorDom();
  for (const f of frames) {
    if (f.dir !== "in" || f.kind !== "binary") continue;
    const m = decodeHubMessage(new Uint8Array(Buffer.from(f.base64, "base64")));
    if (m.type !== 1) continue;
    if (m.target === "JS.AttachComponent") dom.attachRootComponent(m.args[0] as number);
    if (m.target === "JS.RenderBatch") dom.applyBatch(decodeRenderBatch(m.args[1] as Uint8Array));
  }
  return dom;
}

try {
  if (loginEmail) {
    await requestDpdLink(loginEmail, { onFrame: log });
    console.log("login form submitted, DPD confirmed");
  } else {
    const kms = await fetchDpdResults(link, { onFrame: log });
    console.log(`Kennismetingen: ${kms.length}, subject rows: ${kms.reduce((n, k) => n + k.subjects.length, 0)}`);
  }
} catch (e) {
  console.error(e instanceof DpdError ? `failed: ${e.kind}` : "failed: unexpected error");
  process.exitCode = 1;
} finally {
  writeFileSync(out, JSON.stringify({ origin: "https://dpd.hbo-ict.org", recordedAt: new Date(t0).toISOString(), frames }, null, 1));
  console.log(`frames recorded: ${frames.length} → ${out}`);
  const html = opt("--html");
  if (html) {
    try {
      writeFileSync(html, toHtml(replayDom().root));
    } catch {
      console.error("could not rebuild the DOM from the recording");
      process.exitCode = 1;
    }
  }
}
