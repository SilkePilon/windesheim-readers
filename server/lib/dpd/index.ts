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
export { requestDpdLink } from "./login";
export { parseKmTable } from "./parse";

const DEFAULT_TIMEOUT_MS = 30_000;
const LOGOUT_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

export interface DpdDeps {
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  /** Overall limit for the whole import; default 30 s. */
  timeoutMs?: number;
  /** Raw hub frames, for scripts/dpd/record.ts. They hold session data: never log them. */
  onFrame?: FrameLog;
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

function toDpdError(e: unknown): DpdError {
  if (e instanceof DpdError) return e;
  if (e instanceof HubError) return new DpdError(e.reason === "network" ? "unavailable" : "changed", e.message);
  // Anything else is our decoder or flow meeting a DOM or protocol it doesn't know.
  return new DpdError("changed", e instanceof Error ? e.message : "unexpected failure");
}

/**
 * Signs in with a magic login link, opens the results page's circuit, picks the
 * newest semester, expands every Kennismeting and parses the table. Always
 * closes the circuit and logs out. Throws DpdError.
 */
export async function fetchDpdResults(link: string, deps: DpdDeps = {}): Promise<DpdKm[]> {
  const magic = normalizeDpdLink(link);
  if (!magic) throw new DpdError("expired", "not a DPD login link");

  const abort = new AbortController();
  const http: DpdHttpOptions = { fetch: deps.fetch, jar: new CookieJar(), signal: abort.signal };
  let hub: BlazorHub | undefined;

  const run = async (): Promise<DpdKm[]> => {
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
    const { markers, state } = readComponents(await readText(page, "start page"));

    hub = new BlazorHub({
      origin: DPD_ORIGIN,
      cookie: http.jar.header(),
      userAgent: DPD_USER_AGENT,
      WebSocket: deps.WebSocket,
      fetch: deps.fetch,
      signal: abort.signal,
      onFrame: deps.onFrame,
    });
    const circuit = new Circuit(hub, abort.signal);
    await hub.connect();
    await circuit.start(`${DPD_ORIGIN}/`, markers, state);
    await circuit.chooseNewestSemester();
    await circuit.expandKms();
    return parseKmTable(circuit.dom.root);
  };

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new DpdError("unavailable", `no answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const work = run();
  work.catch(() => {}); // after a timeout the abort unwinds it; its error no longer matters

  try {
    return await Promise.race([work, timeout]);
  } catch (e) {
    throw abort.signal.aborted ? new DpdError("unavailable", `no answer within ${timeoutMs} ms`) : toDpdError(e);
  } finally {
    clearTimeout(timer);
    abort.abort();
    hub?.close();
    if (http.jar.has("ap-auth")) await logout({ ...http, signal: undefined });
  }
}
