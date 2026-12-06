// Normalises what a student pastes into the canonical DPD magic-login URL.
import { DPD_ORIGIN } from "./http";

const DPD_HOST = new URL(DPD_ORIGIN).host;
const MAGIC_PATH = "/auth/magic-login";
/** Three base64url segments, like a JWT. */
const BARE_TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function magicUrl(token: string): string {
  return `${DPD_ORIGIN}${MAGIC_PATH}?token=${encodeURIComponent(token)}`;
}

function parse(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/**
 * The magic-login URL (https://dpd.hbo-ict.org/auth/magic-login?token=…) for a
 * pasted link, safelinks-wrapped link or bare token; null for anything else.
 * All whitespace is dropped, since mail clients wrap long links.
 */
export function normalizeDpdLink(input: string): string | null {
  const s = input.replace(/\s+/g, "");
  if (BARE_TOKEN.test(s)) return magicUrl(s);

  let url = parse(s);
  if (url && url.protocol === "https:" && url.hostname.endsWith(".safelinks.protection.outlook.com")) {
    url = parse(url.searchParams.get("url") ?? "");
  }
  if (!url) return null;
  if (url.protocol !== "https:" || url.host !== DPD_HOST || url.username || url.password) return null;
  if (url.pathname !== MAGIC_PATH) return null;
  const token = url.searchParams.get("token");
  return token ? magicUrl(token) : null;
}
