/**
 * A page on this site to return to after logging in: "/…", never another site. Browsers read a
 * backslash as a slash ("/\evil" is "//evil") and drop tabs and newlines from URLs, so those are
 * refused too, like the login page itself.
 */
export function isAppPath(p: unknown): p is string {
  return typeof p === "string" && p.length <= 2048 && /^\/(?![/\\])[^\\\s\u0000-\u001f\u007f]*$/.test(p) && !p.startsWith("/login");
}
