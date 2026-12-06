// Asks DPD to email a magic login link, the way its login form does.
// Calling this for real sends an email to that address: tests mock fetch.
import { CookieJar, DPD_ORIGIN, DpdError, discard, dpdRequest, readText, statusError } from "./http";

const LOGIN_URL = `${DPD_ORIGIN}/auth/login?ReturnUrl=%2F`;
const LOGIN_TIMEOUT_MS = 15_000;

/** name → value of the page's <input> elements. */
function inputs(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [tag] of html.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const a of tag.matchAll(/([^\s=/<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? "");
    const name = attrs.get("name");
    if (name) out.set(name, attrs.get("value") ?? "");
  }
  return out;
}

/** GET the login page, then POST its form with the email. Resolves whatever DPD says about the address. */
export async function requestDpdLink(email: string, fetchImpl?: typeof fetch): Promise<void> {
  const http = { fetch: fetchImpl, jar: new CookieJar(), signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS) };

  const page = await dpdRequest(http, LOGIN_URL, "login page");
  if (page.status !== 200) {
    discard(page);
    throw statusError(page, "login page");
  }
  const fields = inputs(await readText(page, "login page"));
  const token = fields.get("__RequestVerificationToken");
  if (!token) throw new DpdError("changed", "login page: no antiforgery token");
  if (fields.get("_handler") !== "LoginForm") throw new DpdError("changed", "login page: no LoginForm handler");
  if (!fields.has("Model.Email")) throw new DpdError("changed", "login page: no email field");

  const body = new URLSearchParams({ _handler: "LoginForm", __RequestVerificationToken: token, "Model.Email": email });
  const res = await dpdRequest(http, LOGIN_URL, "login form", {
    method: "POST",
    body: body.toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  discard(res);
  if (res.status >= 400) throw statusError(res, "login form");
}
