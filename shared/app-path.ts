/**
 * A page on this site to return to after logging in: "/…", never another site. Browsers read a
 * backslash as a slash ("/\evil" is "//evil") and drop tabs and newlines from URLs, so those are
 * refused too, like the login page itself.
 */
export function isAppPath(p: unknown): p is string {
  return typeof p === "string" && p.length <= 2048 && /^\/(?![/\\])[^\\\s\u0000-\u001f\u007f]*$/.test(p) && !p.startsWith("/login");
}

/**
 * A page to send someone back to after logging in: an app path that isn't a raw API URL nor the
 * Discord OAuth result page (trying again from there starts at the flow's own page).
 */
export function isReturnPath(p: unknown): p is string {
  return isAppPath(p) && !/^\/(?:api|discord\/connected)(?:[/?#]|$)/.test(p);
}
