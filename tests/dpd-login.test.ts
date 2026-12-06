// requestDpdLink against a mocked fetch only. A real POST would email a real person.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DpdError, requestDpdLink } from "../server/lib/dpd/index";

const LOGIN_HTML = readFileSync(new URL("./fixtures/dpd/login.html", import.meta.url), "utf8");
const TOKEN = "CfDJ8FIXTURE_antiforgery_token-REDACTED_0123456789";
const LOGIN_URL = "https://dpd.hbo-ict.org/auth/login?ReturnUrl=%2F";

type Call = { url: string; method: string; headers: Headers; body: string | null };

function mockFetch(handler: (c: Call) => Response | Promise<Response>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit) => {
    const c: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body == null ? null : String(init.body),
    };
    calls.push(c);
    return handler(c);
  };
  return { fetch: f as typeof fetch, calls };
}

const loginPage = () =>
  new Response(LOGIN_HTML, {
    status: 200,
    headers: [
      ["Content-Type", "text/html; charset=utf-8"],
      ["Set-Cookie", ".AspNetCore.Antiforgery.UyEGP7kKAlg=af-cookie-value; path=/; samesite=strict; httponly"],
    ],
  });

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "resolved";
  } catch (e) {
    return e instanceof DpdError ? e.kind : `not a DpdError: ${String(e)}`;
  }
}

describe("requestDpdLink", () => {
  test("GETs the login page, then POSTs the form with the antiforgery token and cookie", async () => {
    const m = mockFetch((c) => (c.method === "GET" ? loginPage() : new Response(LOGIN_HTML, { status: 200 })));
    await requestDpdLink("voornaam.achternaam@windesheim.nl", m.fetch);

    expect(m.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${LOGIN_URL}`, `POST ${LOGIN_URL}`]);
    const post = m.calls[1]!;
    expect(post.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(post.headers.get("cookie")).toBe(".AspNetCore.Antiforgery.UyEGP7kKAlg=af-cookie-value");
    const form = new URLSearchParams(post.body!);
    expect(form.get("_handler")).toBe("LoginForm");
    expect(form.get("__RequestVerificationToken")).toBe(TOKEN);
    expect(form.get("Model.Email")).toBe("voornaam.achternaam@windesheim.nl");
    expect(new Set(form.keys())).toEqual(new Set(["_handler", "__RequestVerificationToken", "Model.Email"]));
  });

  test("a redirect after the POST counts as sent", async () => {
    const m = mockFetch((c) => (c.method === "GET" ? loginPage() : new Response(null, { status: 302, headers: { Location: "/" } })));
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", m.fetch))).toBe("resolved");
  });

  test("a login page without the token is a change, and nothing is POSTed", async () => {
    const m = mockFetch(() => new Response("<html><form method=post></form></html>", { status: 200 }));
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", m.fetch))).toBe("changed");
    expect(m.calls.length).toBe(1);
  });

  test("a rejected POST (4xx) is a change", async () => {
    const m = mockFetch((c) => (c.method === "GET" ? loginPage() : new Response("bad", { status: 400 })));
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", m.fetch))).toBe("changed");
  });

  test("network errors, 5xx and Cloudflare challenges mean DPD is unavailable", async () => {
    const down = mockFetch(() => {
      throw new TypeError("fetch failed");
    });
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", down.fetch))).toBe("unavailable");

    const err = mockFetch(() => new Response("oops", { status: 502 }));
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", err.fetch))).toBe("unavailable");

    const cf = mockFetch(
      () => new Response("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } }),
    );
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", cf.fetch))).toBe("unavailable");

    const postFails = mockFetch((c) => (c.method === "GET" ? loginPage() : new Response("", { status: 503 })));
    expect(await kindOf(requestDpdLink("a.b@windesheim.nl", postFails.fetch))).toBe("unavailable");
  });
});
