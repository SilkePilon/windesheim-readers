import { isAppPath } from "@shared/app-path";

/** Where to land after logging in: the page that sent you to /login (an in-app path only), else home. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return isAppPath(from) ? from : "/";
}

/** The login page: RequireAuth's router state first, else `?from=` (a redirect from the server). */
export function loginReturnPath(state: unknown, search: URLSearchParams): string {
  const back = returnPath(state);
  return back !== "/" ? back : returnPath({ from: search.get("from") });
}
