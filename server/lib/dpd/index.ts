// DPD (dpd.hbo-ict.org) client: request a login link, then read a student's
// real Kennismeting scores over DPD's Blazor Server protocol, without a browser.
//
// The link, its token, the ap-auth cookie and the circuit data only ever live
// in memory here. Error messages never contain them; nothing is logged.
import type { DpdKm } from "../../../shared/km";
import { Circuit, readComponents } from "./circuit";
import { CookieJar, DPD_ORIGIN, DPD_USER_AGENT, DpdError, discard, dpdRequest, readText, statusError, type DpdHttpOptions } from "./http";
import { normalizeDpdLink } from "./link";
import { BlazorHub, HubError, type FrameLog } from "./msgpack-hub";
import { parseKmTable } from "./parse";

export type { DpdKm } from "../../../shared/km";
export { DpdError, type DpdErrorKind } from "./http";
export { normalizeDpdLink } from "./link";
export { parseKmTable } from "./parse";

const LOGIN_URL = `${DPD_ORIGIN}/auth/login?ReturnUrl=%2F`;
const DEFAULT_TIMEOUT_MS = 30_000;
const LINK_TIMEOUT_MS = 20_000;
const LOGOUT_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

export interface DpdDeps {
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  /** Overall limit for the whole flow; default 30 s for an import, 20 s for a link request. */
  timeoutMs?: number;
  /** Raw hub frames, for scripts/dpd/record.ts. They hold session data: never log them. */
  onFrame?: FrameLog;
  /** How long one circuit step may take; default 15 s. Tests shorten it. */
  stepMs?: number;
}

/** GET the magic link (following same-site redirects) until DPD sets ap-auth. */
async function signIn(http: DpdHttpOptions, link: string): Promise<void> {
  let url = link;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await dpdRequest(http, url, "magic link");
    discard(res);
    if (http.jar.has("ap-auth")) return;
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    const next = location ? new URL(location, url) : null;
    if (!next || next.origin !== DPD_ORIGIN) break;
    url = next.href;
  }
  throw new DpdError("expired", "no session after the magic link");
}

async function logout(http: DpdHttpOptions): Promise<void> {
  try {
    const res = await dpdRequest(http, `${DPD_ORIGIN}/auth/logout`, "logout", { signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS) });
    discard(res);
  } catch {
    // Best effort: the session expires on its own.
  }
}

/** Messages stay fixed labels: other errors' messages may carry DPD's text and are dropped. */
function toDpdError(e: unknown): DpdError {
  if (e instanceof DpdError) return e;
  if (e instanceof HubError) {
    // A circuit handler's own DpdError travels through the hub as the cause.
    if (e.cause instanceof DpdError) return e.cause;
    return new DpdError(e.reason === "network" ? "unavailable" : "changed", e.message);
  }
  // Anything else is a decoder or the DOM meeting data it doesn't know.
  return new DpdError("changed", "unexpected data from DPD");
}

/** A flow's HTTP state, and a way to open a page's circuit that `inSession` closes afterwards. */
interface Session {
  http: DpdHttpOptions;
  openCircuit(pageUri: string, html: string): Promise<Circuit>;
}

/**
 * Runs `work` within the overall limit, then always closes the circuit and calls `after`
 * (which must not wait: the limit holds). Throws DpdError with a fixed label.
 */
async function inSession<T>(deps: DpdDeps, defaultTimeoutMs: number, work: (s: Session) => Promise<T>, after?: (http: DpdHttpOptions) => void): Promise<T> {
  const abort = new AbortController();
  const http: DpdHttpOptions = { fetch: deps.fetch, jar: new CookieJar(), signal: abort.signal };
  let hub: BlazorHub | undefined;

  const openCircuit = async (pageUri: string, html: string): Promise<Circuit> => {
    const { markers, state } = readComponents(html);
    hub = new BlazorHub({
      origin: DPD_ORIGIN,
      cookie: http.jar.header(),
      userAgent: DPD_USER_AGENT,
      WebSocket: deps.WebSocket,
      fetch: deps.fetch,
      signal: abort.signal,
      onFrame: deps.onFrame,
    });
    const circuit = new Circuit(hub, abort.signal, deps.stepMs);
    await hub.connect();
    await circuit.start(pageUri, markers, state);
    return circuit;
  };

  const timeoutMs = deps.timeoutMs ?? defaultTimeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new DpdError("unavailable", `no answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const running = work({ http, openCircuit });
  running.catch(() => {}); // after a timeout the abort unwinds it; its error no longer matters

  try {
    return await Promise.race([running, timeout]);
  } catch (e) {
    throw abort.signal.aborted ? new DpdError("unavailable", `no answer within ${timeoutMs} ms`) : toDpdError(e);
  } finally {
    clearTimeout(timer);
    abort.abort();
    hub?.close();
    after?.(http);
  }
}

/**
 * Asks DPD to email a magic login link to `email`: opens the login page's circuit,
 * fills in the form and submits it, the way a browser does. DPD answers the same
 * whether or not it knows the address. Calling this for real sends an email.
 * Throws DpdError. Callers log only `kind`: never the address.
 */
export async function requestDpdLink(email: string, deps: DpdDeps = {}): Promise<void> {
  await inSession(deps, LINK_TIMEOUT_MS, async ({ http, openCircuit }) => {
    const page = await dpdRequest(http, LOGIN_URL, "login page");
    if (page.status !== 200) {
      discard(page);
      throw statusError(page, "login page");
    }
    const circuit = await openCircuit(LOGIN_URL, await readText(page, "login page"));
    await circuit.requestLoginLink(email);
  });
}

/**
 * Signs in with a magic login link, opens the results page's circuit, picks the
 * newest semester, expands every Kennismeting and parses the table. Always
 * closes the circuit and sends the logout (without waiting for its answer).
 * Throws DpdError. Callers log only `kind`: never the message's cause, link or cookie.
 */
export async function fetchDpdResults(link: string, deps: DpdDeps = {}): Promise<DpdKm[]> {
  const magic = normalizeDpdLink(link);
  if (!magic) throw new DpdError("expired", "not a DPD login link");

  return inSession(
    deps,
    DEFAULT_TIMEOUT_MS,
    async ({ http, openCircuit }) => {
      await signIn(http, magic);

      const page = await dpdRequest(http, `${DPD_ORIGIN}/`, "start page");
      if (page.status >= 300 && page.status < 400) {
        discard(page);
        throw new DpdError("expired", "start page sent us to the login page");
      }
      if (page.status !== 200) {
        discard(page);
        throw statusError(page, "start page");
      }
      const circuit = await openCircuit(`${DPD_ORIGIN}/`, await readText(page, "start page"));
      await circuit.chooseNewestSemester();
      await circuit.expandKms();
      return parseKmTable(circuit.dom.root);
    },
    // Not awaited, so the overall limit holds; the request itself starts right here.
    (http) => {
      if (http.jar.has("ap-auth")) void logout({ ...http, signal: undefined });
    },
  );
}
