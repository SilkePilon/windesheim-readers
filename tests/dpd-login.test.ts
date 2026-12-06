// requestDpdLink offline: a fake fetch plus a fake WebSocket that replays the recorded
// login page (tests/fixtures/dpd/login-session.json, submitted with a reserved
// example.com address). A real run would email a real person.
import { describe, expect, test } from "bun:test";
import { decode, encode } from "@msgpack/msgpack";
import { DpdError, requestDpdLink } from "../server/lib/dpd/index";
import { fakeWebSocket, ReplayServer, startPageFor, type RecordedFrame } from "./dpd-fake";
import loginSession from "./fixtures/dpd/login-session.json";

const ORIGIN = "https://dpd.hbo-ict.org";
const LOGIN_URL = `${ORIGIN}/auth/login?ReturnUrl=%2F`;
const EMAIL = "noreply@example.com";
const ANTIFORGERY = ".AspNetCore.Antiforgery.UyEGP7kKAlg=af-cookie-value";
const CONN = "CONN-0815";
const LOGIN_PAGE = startPageFor(loginSession);

type Call = { method: string; url: string; cookie: string | null };

function fakeFetch(page: () => Response | Promise<Response> = () => loginPage()) {
  const calls: Call[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, cookie: new Headers(init?.headers).get("cookie") });
    if (url === LOGIN_URL && method === "GET") return page();
    if (url === `${ORIGIN}/_blazor/negotiate?negotiateVersion=1`)
      return Response.json({ negotiateVersion: 1, connectionToken: CONN, availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }] });
    return new Response("not found", { status: 404 });
  };
  return { fetch: f as typeof fetch, calls };
}

const loginPage = () =>
  new Response(LOGIN_PAGE, {
    status: 200,
    headers: [
      ["Content-Type", "text/html; charset=utf-8"],
      ["Set-Cookie", `${ANTIFORGERY}; path=/; samesite=strict; httponly`],
    ],
  });

/** The recording with `edit` applied to each decoded frame (return null to drop it). */
function edited(edit: (msg: unknown[], f: RecordedFrame) => unknown[] | null): { frames: RecordedFrame[] } {
  const frames: RecordedFrame[] = [];
  for (const f of loginSession.frames as RecordedFrame[]) {
    if (f.kind !== "binary") {
      frames.push(f);
      continue;
    }
    const msg = edit(decode(Buffer.from(f.base64, "base64")) as unknown[], f);
    if (msg) frames.push({ ...f, base64: Buffer.from(encode(msg)).toString("base64") });
  }
  return { frames };
}

/** Index of the frame answering our submit (the second DispatchEventAsync, call id "2"). */
const isSubmitReply = (m: unknown[]) => m[0] === 1 && m[3] === "JS.EndInvokeDotNet" && (m[4] as unknown[])[0] === "2";

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "resolved";
  } catch (e) {
    return e instanceof DpdError ? e.kind : `not a DpdError: ${String(e)}`;
  }
}

describe("requestDpdLink", () => {
  test("fills in and submits the login form over the circuit, like a browser", async () => {
    const server = new ReplayServer(loginSession);
    const ws = fakeWebSocket(server);
    const http = fakeFetch();

    await requestDpdLink(EMAIL, { fetch: http.fetch, WebSocket: ws.WebSocket });

    expect(server.mismatches).toEqual([]);
    expect(server.actions.map((a) => a.target)).toEqual(["StartCircuit", "UpdateRootComponents", "BeginInvokeDotNetFromJS", "BeginInvokeDotNetFromJS"]);
    const [change, submit] = server.actions.slice(2).map((a) => JSON.parse(a.args[4] as string) as [{ eventName: string; eventFieldInfo: unknown }, unknown]);
    expect(change![0].eventName).toBe("change");
    expect(change![1]).toEqual({ value: EMAIL });
    expect(submit![0].eventName).toBe("submit");
    expect(submit![1]).toEqual({});

    // No plain form POST: DPD ignores it, which is why no mail ever came.
    expect(http.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${LOGIN_URL}`, `POST ${ORIGIN}/_blazor/negotiate?negotiateVersion=1`]);
    expect(http.calls[1]!.cookie).toBe(ANTIFORGERY);
    const sock = ws.sockets[0]!;
    expect(sock.options?.headers).toMatchObject({ Cookie: ANTIFORGERY, Origin: ORIGIN });
    expect(sock.closedByClient).toBe(true);
  });

  test("no confirmation after the submit is a change", async () => {
    // Drop every render batch after the submit, so DPD's success alert never appears.
    let submitted = false;
    const recording = edited((m) => {
      if (m[0] === 1 && m[3] === "BeginInvokeDotNetFromJS" && (m[4] as unknown[])[0] === "2") submitted = true;
      return submitted && m[0] === 1 && m[3] === "JS.RenderBatch" ? null : m;
    });
    const server = new ReplayServer(recording);
    const ws = fakeWebSocket(server);
    expect(await kindOf(requestDpdLink(EMAIL, { fetch: fakeFetch().fetch, WebSocket: ws.WebSocket, stepMs: 100 }))).toBe("changed");
    expect(ws.sockets[0]!.closedByClient).toBe(true);
  });

  test("a rejected submit is a change", async () => {
    const recording = edited((m) => (isSubmitReply(m) ? [1, {}, null, "JS.EndInvokeDotNet", ["2", false, "SERVERTEXT"], []] : m));
    const ws = fakeWebSocket(new ReplayServer(recording));
    expect(await kindOf(requestDpdLink(EMAIL, { fetch: fakeFetch().fetch, WebSocket: ws.WebSocket }))).toBe("changed");
  });

  test("a submit that is never answered is unavailable once the step limit passes", async () => {
    const recording = edited((m) => (isSubmitReply(m) ? null : m));
    const ws = fakeWebSocket(new ReplayServer(recording));
    expect(await kindOf(requestDpdLink(EMAIL, { fetch: fakeFetch().fetch, WebSocket: ws.WebSocket, stepMs: 100 }))).toBe("unavailable");
  });

  test("the overall limit closes the socket: unavailable", async () => {
    const ws = fakeWebSocket({ onMessage() {} }); // never answers the handshake
    expect(await kindOf(requestDpdLink(EMAIL, { fetch: fakeFetch().fetch, WebSocket: ws.WebSocket, timeoutMs: 100 }))).toBe("unavailable");
    expect(ws.sockets[0]!.closedByClient).toBe(true);
  });

  test("a login page without Blazor components is a change, and no circuit is opened", async () => {
    const ws = fakeWebSocket(new ReplayServer(loginSession));
    const http = fakeFetch(() => new Response("<html><form method=post></form></html>", { status: 200 }));
    expect(await kindOf(requestDpdLink(EMAIL, { fetch: http.fetch, WebSocket: ws.WebSocket }))).toBe("changed");
    expect(ws.sockets).toEqual([]);
    expect(http.calls.length).toBe(1);
  });

  test("network errors, 5xx and Cloudflare challenges mean DPD is unavailable", async () => {
    const run = (page: () => Response | Promise<Response>) => kindOf(requestDpdLink(EMAIL, { fetch: fakeFetch(page).fetch, WebSocket: fakeWebSocket(new ReplayServer(loginSession)).WebSocket }));
    expect(await run(() => Promise.reject(new TypeError("fetch failed")))).toBe("unavailable");
    expect(await run(() => new Response("oops", { status: 502 }))).toBe("unavailable");
    expect(await run(() => new Response("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } }))).toBe("unavailable");
  });
});
