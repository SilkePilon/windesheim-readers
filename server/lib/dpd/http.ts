// Shared HTTP plumbing for talking to DPD: the error type, an in-memory cookie
// jar and a fetch wrapper that maps transport failures to DpdError.
//
// Nothing here may put a URL, token, cookie or email address into an error
// message: callers pass a fixed label ("magic link", "start page") instead.

export const DPD_ORIGIN = "https://dpd.hbo-ict.org";
export const DPD_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

export type DpdErrorKind = "expired" | "unavailable" | "changed" | "empty";

/**
 * expired: the login link was used or is too old.
 * unavailable: DPD is down, slow, or behind a Cloudflare challenge.
 * changed: DPD answered, but not in the shape this client understands.
 * empty: the results table is there, but has no Kennismeting rows yet (e.g. at semester start).
 */
export class DpdError extends Error {
  readonly kind: DpdErrorKind;
  constructor(kind: DpdErrorKind, detail?: string) {
    super(detail ? `DPD ${kind}: ${detail}` : `DPD ${kind}`);
    this.name = "DpdError";
    this.kind = kind;
  }
}

/** Cookies for one DPD session; lives only in memory. */
export class CookieJar {
  private cookies = new Map<string, string>();

  absorb(res: Response): void {
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(";", 1)[0]!;
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === "" || /expires=Thu, 01 Jan 1970/i.test(c) || /max-age=0\b/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

/** Cloudflare marks its challenge pages with this header. */
export function isCloudflareChallenge(res: Response): boolean {
  return res.headers.get("cf-mitigated") === "challenge";
}

/** Responses that mean "DPD can't serve us right now" rather than "DPD changed". */
export function isUnavailable(res: Response): boolean {
  return res.status >= 500 || res.status === 429 || isCloudflareChallenge(res);
}

/** The error for a response that wasn't the one we expected. */
export function statusError(res: Response, label: string): DpdError {
  return new DpdError(isUnavailable(res) ? "unavailable" : "changed", `${label}: HTTP ${res.status}`);
}

export function discard(res: Response): void {
  res.body?.cancel().catch(() => {});
}

export interface DpdHttpOptions {
  fetch?: typeof fetch;
  jar: CookieJar;
  signal?: AbortSignal;
}

/** fetch with the jar's cookies, no automatic redirects, and DpdError on failure. */
export async function dpdRequest(
  opts: DpdHttpOptions,
  url: string,
  label: string,
  init: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<Response> {
  const headers: Record<string, string> = { "User-Agent": DPD_USER_AGENT, ...init.headers };
  const cookie = opts.jar.header();
  if (cookie) headers.Cookie = cookie;
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(url, {
      method: init.method ?? "GET",
      body: init.body,
      headers,
      redirect: "manual",
      signal: init.signal ?? opts.signal,
    });
  } catch {
    // The original error can name the URL; never pass it on.
    throw new DpdError("unavailable", `${label}: request failed`);
  }
  opts.jar.absorb(res);
  if (isUnavailable(res)) {
    discard(res);
    throw statusError(res, label);
  }
  return res;
}

/** Reads a body, mapping a broken stream to `unavailable`. */
export async function readText(res: Response, label: string): Promise<string> {
  try {
    return await res.text();
  } catch {
    throw new DpdError("unavailable", `${label}: response broke off`);
  }
}
