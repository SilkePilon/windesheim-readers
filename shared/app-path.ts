/**
 * A page on this site to return to after logging in: "/…", never another site. Browsers read a
 * backslash as a slash ("/\evil" is "//evil") and drop tabs and newlines from URLs, so those are
 * refused too, like the login page itself.
 */
export function isAppPath(p: unknown): p is string {
  return typeof p === "string" && p.length <= 2048 && /^\/(?![/\\])[^\\\s\u0000-\u001f\u007f]*$/.test(p) && !p.startsWith("/login");
}

/** Not pages to return to: raw API URLs, and the Discord OAuth result page (trying again from there starts at the flow's own page). */
const NO_RETURN = /^\/(?:api|discord\/connected)(?:\/|$)/i;

/** A page to send someone back to after logging in: an app path that isn't an API URL nor the Discord result page. */
export function isReturnPath(p: unknown): p is string {
  if (!isAppPath(p)) return false;
  try {
    // The path as the browser and the server read it: dot segments resolved, escapes decoded.
    return !NO_RETURN.test(decodeURI(new URL(p, "http://x").pathname));
  } catch {
    return false;
  }
}
