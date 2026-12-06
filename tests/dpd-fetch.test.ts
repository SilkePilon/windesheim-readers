// fetchDpdResults end to end, offline: a fake fetch plus a fake WebSocket that
// replays the recorded authenticated session (tests/fixtures/dpd/session.json).
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { decode, encode } from "@msgpack/msgpack";
import { frame, splitFrames } from "../server/lib/dpd/msgpack-hub";
import { DpdError, fetchDpdResults, requestDpdLink } from "../server/lib/dpd/index";
import { fakeWebSocket, ReplayServer, startPageFor, type FakeServer, type FakeSocket } from "./dpd-fake";
import session from "./fixtures/dpd/session.json";

const ORIGIN = "https://dpd.hbo-ict.org";
const TOKEN = "sekret1.sekret2.sekret3";
const LINK = `${ORIGIN}/auth/magic-login?token=${TOKEN}`;
const COOKIE = "COOKIE-SECRET-4711";
const CONN = "CONN-SECRET-0815";
const START_PAGE = startPageFor(session);

type Call = { method: string; url: string; cookie: string | null };

interface FakeDpd {
  magic?: (url: string) => Response | Promise<Response>;
  logout?: () => Response | Promise<Response>;
  page?: () => Response | Promise<Response>;
  negotiate?: () => Response | Promise<Response>;
}

function fakeFetch(o: FakeDpd = {}) {
  const calls: Call[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, cookie: new Headers(init?.headers).get("cookie") });
    const path = url.slice(ORIGIN.length);
    if (path.startsWith("/auth/magic-login"))
      return o.magic ? o.magic(url) : new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": `ap-auth=${COOKIE}; path=/; secure; httponly` } });
    if (path === "/") return o.page ? o.page() : new Response(START_PAGE, { status: 200, headers: { "Content-Type": "text/html" } });
    if (path === "/_blazor/negotiate?negotiateVersion=1")
      return o.negotiate
        ? o.negotiate()
        : Response.json({ negotiateVersion: 1, connectionToken: CONN, availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }] });
    if (path === "/auth/logout" && o.logout) return o.logout();
    if (path === "/auth/logout") return new Response(null, { status: 302, headers: { Location: "/auth/login", "Set-Cookie": "ap-auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" } });
    return new Response("not found", { status: 404 });
  };
  return { fetch: f as typeof fetch, calls };
}

/** A hub server that answers the handshake, then lets `onAction` script the rest. */
function scriptedServer(onAction: (ws: FakeSocket, target: string, args: unknown[]) => void, handshake = "{}\u001e"): FakeServer {
  return {
    onMessage(ws, data) {
      if (typeof data === "string") {
        if (handshake) ws.deliver(handshake);
        return;
      }
      // Only the target matters here: [1, {}, id, target, ...]
      for (const p of splitFrames(data).frames) {
        const m = decode(p) as unknown[];
        if (m[0] === 1) onAction(ws, m[3] as string, m[4] as unknown[]);
      }
    },
  };
}

const serverFrame = (msg: unknown[]) => frame(encode(msg));

async function failure(p: Promise<unknown>): Promise<DpdError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DpdError) return e;
    throw new Error(`expected a DpdError, got ${String(e)}`);
  }
  throw new Error("expected a failure");
}

describe("fetchDpdResults", () => {
  test("replays the recorded session and returns the parsed Kennismetingen", async () => {
    const server = new ReplayServer(session);
    const ws = fakeWebSocket(server);
    const http = fakeFetch();

    const kms = await fetchDpdResults(`  ${LINK}\n`, { fetch: http.fetch, WebSocket: ws.WebSocket });

    expect(server.mismatches).toEqual([]);
    expect(kms.map((k) => k.km)).toEqual([1, 2, 3, 4]);
    const km4 = kms.find((k) => k.km === 4)!;
    expect(km4.subjects.map((s) => s.subject)).toEqual(["Gebruikersinteractie", "Software", "Organisatieprocessen"]);
    expect(km4.subjects[0]!.cells.analyseren).toEqual({ correct: 6, total: 9 });

    // Same client actions as the browser-equivalent recording: StartCircuit, UpdateRootComponents, 1 change, 4 clicks.
    expect(server.actions.map((a) => a.target)).toEqual([
      "StartCircuit",
      "UpdateRootComponents",
      ...Array(5).fill("BeginInvokeDotNetFromJS"),
    ]);
    // Every render batch is acked once, in order, without an error.
    const acks = server.replies.filter((r) => r.target === "OnRenderCompleted").map((r) => r.args);
    expect(acks).toEqual(Array.from({ length: 13 }, (_, i) => [i + 2, null]));

    expect(http.calls.map((c) => `${c.method} ${c.url.replace(TOKEN, "<token>")}`)).toEqual([
      `GET ${ORIGIN}/auth/magic-login?token=<token>`,
      `GET ${ORIGIN}/`,
      `POST ${ORIGIN}/_blazor/negotiate?negotiateVersion=1`,
      `GET ${ORIGIN}/auth/logout`,
    ]);
    expect(http.calls.slice(1).every((c) => c.cookie === `ap-auth=${COOKIE}`)).toBe(true);
    const sock = ws.sockets[0]!;
    expect(sock.url).toBe(`wss://dpd.hbo-ict.org/_blazor?id=${CONN}`);
    expect(sock.options?.headers).toMatchObject({ Cookie: `ap-auth=${COOKIE}`, Origin: ORIGIN });
    expect(sock.closedByClient).toBe(true);
  });

  test("no ap-auth cookie after the magic link: expired, and no logout is needed", async () => {
    const http = fakeFetch({ magic: () => new Response("<html>login</html>", { status: 200 }) });
    const ws = fakeWebSocket(new ReplayServer(session));
    expect((await failure(fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: ws.WebSocket }))).kind).toBe("expired");
    expect(http.calls.map((c) => c.url.slice(ORIGIN.length, ORIGIN.length + 17))).toEqual(["/auth/magic-login"]);
    expect(ws.sockets.length).toBe(0);
  });

  test("the start page sending us back to the login page: expired, and we still log out", async () => {
    const http = fakeFetch({ page: () => new Response(null, { status: 302, headers: { Location: "/auth/login?ReturnUrl=%2F" } }) });
    expect((await failure(fetchDpdResults(LINK, { fetch: http.fetch }))).kind).toBe("expired");
    expect(http.calls.at(-1)!.url).toBe(`${ORIGIN}/auth/logout`);
  });

  test("an unexpected hub Close with an error is a change; the socket closes and we log out", async () => {
    const server = scriptedServer((ws, target) => {
      if (target === "StartCircuit") ws.deliver(serverFrame([7, "Connection closed with an error.", false]));
    });
    const ws = fakeWebSocket(server);
    const http = fakeFetch();
    const err = await failure(fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: ws.WebSocket }));
    expect(err.kind).toBe("changed");
    expect(ws.sockets[0]!.readyState).toBe(3);
    expect(http.calls.at(-1)).toMatchObject({ method: "GET", url: `${ORIGIN}/auth/logout`, cookie: `ap-auth=${COOKIE}` });
  });

  test("a render batch that doesn't decode is a change, and is acked with an error", async () => {
    const sent: unknown[][] = [];
    const server = scriptedServer((ws, target, args) => {
      if (target === "StartCircuit") ws.deliver(serverFrame([3, {}, "0", 3, "circuit"]));
      if (target === "UpdateRootComponents") {
        ws.deliver(serverFrame([1, {}, null, "JS.AttachComponent", [0, "1"], []]));
        ws.deliver(serverFrame([1, {}, null, "JS.RenderBatch", [2, Uint8Array.of(1, 2, 3)], []]));
      }
      if (target === "OnRenderCompleted") sent.push(args);
    });
    const ws = fakeWebSocket(server);
    const err = await failure(fetchDpdResults(LINK, { fetch: fakeFetch().fetch, WebSocket: ws.WebSocket }));
    expect(err.kind).toBe("changed");
    expect(sent.length).toBe(1);
    expect(sent[0]![0]).toBe(2);
    expect(typeof sent[0]![1]).toBe("string");
  });

  test("a rejected event is a change", async () => {
    // Replay up to the semester change, then answer the change with a failure.
    const replay = new ReplayServer(session);
    const server: FakeServer = {
      onMessage(ws, data) {
        if (replay.actions.length >= 2 && typeof data !== "string") {
          const m = decode(splitFrames(data).frames[0]!) as unknown[];
          if (m[3] === "BeginInvokeDotNetFromJS") {
            const callId = (m[4] as unknown[])[0];
            ws.deliver(serverFrame([1, {}, null, "JS.EndInvokeDotNet", [callId, false, "There was an exception invoking 'DispatchEventAsync'"], []]));
            return;
          }
        }
        replay.onMessage(ws, data);
      },
    };
    const err = await failure(fetchDpdResults(LINK, { fetch: fakeFetch().fetch, WebSocket: fakeWebSocket(server).WebSocket }));
    expect(err.kind).toBe("changed");
  });

  test("a timeout is unavailable, closes the socket and still logs out", async () => {
    const ws = fakeWebSocket(scriptedServer(() => {}, "")); // never answers the handshake
    const http = fakeFetch();
    const t0 = Date.now();
    const err = await failure(fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: ws.WebSocket, timeoutMs: 150 }));
    expect(err.kind).toBe("unavailable");
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(ws.sockets[0]!.readyState).toBe(3);
    expect(http.calls.at(-1)!.url).toBe(`${ORIGIN}/auth/logout`);
  });

  test("a hanging request is aborted by the timeout", async () => {
    let aborted = false;
    const hang: typeof fetch = ((_: unknown, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as typeof fetch;
    const err = await failure(fetchDpdResults(LINK, { fetch: hang, timeoutMs: 100 }));
    expect(err.kind).toBe("unavailable");
    expect(aborted).toBe(true);
  });

  test("network errors, 5xx and Cloudflare challenges are unavailable", async () => {
    const cases: FakeDpd[] = [
      { magic: () => Promise.reject(new TypeError("Unable to connect")) },
      { magic: () => new Response("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } }) },
      { page: () => new Response("Bad gateway", { status: 502 }) },
      { negotiate: () => new Response("unavailable", { status: 503 }) },
      { negotiate: () => Promise.reject(new TypeError("socket hang up")) },
    ];
    for (const c of cases) {
      const err = await failure(fetchDpdResults(LINK, { fetch: fakeFetch(c).fetch, WebSocket: fakeWebSocket(new ReplayServer(session)).WebSocket }));
      expect(err.kind).toBe("unavailable");
    }
  });

  test("a start page without Blazor components is a change", async () => {
    const http = fakeFetch({ page: () => new Response("<html><body>Onderhoud</body></html>", { status: 200 }) });
    expect((await failure(fetchDpdResults(LINK, { fetch: http.fetch }))).kind).toBe("changed");
  });

  test("a link that isn't a DPD login link is rejected before any request", async () => {
    const http = fakeFetch();
    expect((await failure(fetchDpdResults("https://evil.example/auth/magic-login?token=x", { fetch: http.fetch }))).kind).toBe("expired");
    expect(http.calls.length).toBe(0);
  });

  test("same-origin redirects after the magic link are followed until ap-auth is set", async () => {
    const http = fakeFetch({
      magic: (url) =>
        url.includes("step=2")
          ? new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": `ap-auth=${COOKIE}; path=/` } })
          : url.includes("step=1")
            ? new Response(null, { status: 302, headers: { Location: `${ORIGIN}/auth/magic-login?step=2` } })
            : new Response(null, { status: 302, headers: { Location: "/auth/magic-login?step=1" } }),
    });
    const kms = await fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: fakeWebSocket(new ReplayServer(session)).WebSocket });
    expect(kms.length).toBe(4);
    expect(http.calls.slice(0, 4).map((c) => c.url.slice(ORIGIN.length).replace(TOKEN, "<token>"))).toEqual([
      "/auth/magic-login?token=<token>",
      "/auth/magic-login?step=1",
      "/auth/magic-login?step=2",
      "/",
    ]);
  });

  test("a redirect to another origin is not followed: expired", async () => {
    const http = fakeFetch({
      magic: () => new Response(null, { status: 302, headers: { Location: "https://evil.example/collect", "Set-Cookie": "other=1" } }),
    });
    const calls: string[] = [];
    const spy: typeof fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input));
      return http.fetch(input, init);
    }) as typeof fetch;
    expect((await failure(fetchDpdResults(LINK, { fetch: spy }))).kind).toBe("expired");
    expect(calls.length).toBe(1);
    expect(calls.some((c) => c.includes("evil.example"))).toBe(false);
  });

  test("an event that is never answered is unavailable once the step limit passes", async () => {
    // Replays the recording but swallows the semester change.
    const replay = new ReplayServer(session);
    const server: FakeServer = {
      onMessage(ws, data) {
        if (typeof data !== "string" && splitFrames(data).frames.some((p) => (decode(p) as unknown[])[3] === "BeginInvokeDotNetFromJS")) return;
        replay.onMessage(ws, data);
      },
    };
    const http = fakeFetch();
    const t0 = Date.now();
    const err = await failure(fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: fakeWebSocket(server).WebSocket, stepMs: 300, timeoutMs: 20_000 }));
    expect(err.kind).toBe("unavailable");
    expect(err.message).toContain("change event not answered in time");
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(http.calls.at(-1)!.url).toBe(`${ORIGIN}/auth/logout`);
  });

  test("the overall limit includes the logout: a hanging logout doesn't hold the result", async () => {
    const http = fakeFetch({ logout: () => new Promise<Response>(() => {}) });
    const t0 = Date.now();
    const err = await failure(fetchDpdResults(LINK, { fetch: http.fetch, WebSocket: fakeWebSocket(scriptedServer(() => {}, "")).WebSocket, timeoutMs: 150 }));
    expect(err.kind).toBe("unavailable");
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(http.calls.at(-1)!.url).toBe(`${ORIGIN}/auth/logout`);
  });
});

describe("secrets never leak into errors or the console", () => {
  const EMAIL = "geheim.persoon@windesheim.nl";
  // SERVERTEXT stands for anything DPD itself says: it must not reach messages either.
  const SECRETS = [TOKEN, "sekret1", COOKIE, CONN, EMAIL, "geheim.persoon", "SERVERTEXT"];
  const spies: ReturnType<typeof spyOn>[] = [];

  beforeEach(() => {
    for (const k of ["log", "info", "warn", "error", "debug", "trace"] as const) spies.push(spyOn(console, k));
  });
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  function assertClean(errors: DpdError[]): void {
    for (const e of errors) {
      const text = [e.message, e.stack ?? "", String(e), Bun.inspect(e)].join("\n");
      for (const s of SECRETS) expect(text).not.toContain(s);
    }
    const consoleText = spies.flatMap((s) => (s.mock.calls.flat() as unknown[]).map((x) => (typeof x === "string" ? x : Bun.inspect(x)))).join("\n");
    for (const s of SECRETS) expect(consoleText).not.toContain(s);
  }

  test("failing fetchDpdResults flows", async () => {
    const run = (http: ReturnType<typeof fakeFetch>, server: FakeServer, timeoutMs?: number) =>
      failure(fetchDpdResults(`https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(LINK)}&data=x`, { fetch: http.fetch, WebSocket: fakeWebSocket(server).WebSocket, timeoutMs }));
    const replay = () => new ReplayServer(session);
    const errors = [
      await run(fakeFetch({ magic: () => new Response(`expired ${TOKEN}`, { status: 200 }) }), replay()),
      await run(fakeFetch({ magic: () => Promise.reject(new TypeError(`Unable to connect to ${LINK}`)) }), replay()),
      await run(fakeFetch({ page: () => new Response(`error for ${COOKIE}`, { status: 500 }) }), replay()),
      await run(fakeFetch({ negotiate: () => Promise.reject(new TypeError(`failed ${ORIGIN}/_blazor?id=${CONN}`)) }), replay()),
      await run(fakeFetch(), scriptedServer((ws, t) => t === "StartCircuit" && ws.deliver(serverFrame([7, "SERVERTEXT closed with an error.", false])))),
      await run(fakeFetch(), scriptedServer(() => {}, "{\"error\":\"SERVERTEXT protocol 'blazorpack' is not available\"}\u001e")),
      await run(fakeFetch(), scriptedServer((ws, t) => t === "StartCircuit" && ws.deliver(serverFrame([3, {}, "0", 1, "SERVERTEXT exception in StartCircuit"])))),
      await run(fakeFetch(), scriptedServer((ws, t) => t === "StartCircuit" && ws.deliver(serverFrame([1, {}, null, "JS.BeginInvokeJS", [2, "Blazor._internal.attachWebRendererInterop", "SERVERTEXT{not json", 3, 0], []])))),
      await run(fakeFetch(), scriptedServer(() => {}, ""), 100),
    ];
    expect(errors.map((e) => e.kind)).toEqual(["expired", "unavailable", "unavailable", "unavailable", "changed", "changed", "changed", "changed", "unavailable"]);
    assertClean(errors);
  });

  test("failing requestDpdLink flows", async () => {
    const page = () => new Response(START_PAGE, { status: 200, headers: { "Content-Type": "text/html" } });
    const http = (login: () => Response | Promise<Response>) =>
      (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/login")) return login();
        if (url.includes("/_blazor/negotiate"))
          return Response.json({ negotiateVersion: 1, connectionToken: CONN, availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }] });
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;
    const errors: DpdError[] = [];
    for (const [login, server] of [
      [() => Promise.reject(new TypeError(`could not send ${EMAIL}`)), scriptedServer(() => {})],
      [() => new Response("<html>no components SERVERTEXT</html>", { status: 200 }), scriptedServer(() => {})],
      [() => new Response("down", { status: 503 }), scriptedServer(() => {})],
      [page, scriptedServer((ws, t) => t === "StartCircuit" && ws.deliver(serverFrame([3, {}, "0", 1, `SERVERTEXT exception for ${EMAIL}`])))],
    ] as const) {
      try {
        await requestDpdLink(EMAIL, { fetch: http(login), WebSocket: fakeWebSocket(server).WebSocket });
      } catch (e) {
        errors.push(e as DpdError);
      }
    }
    expect(errors.map((e) => e.kind)).toEqual(["unavailable", "changed", "unavailable", "changed"]);
    assertClean(errors);
  });

});
