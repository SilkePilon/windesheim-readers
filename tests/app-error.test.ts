// app.onError: an unexpected error answers a bare 500 INTERNAL and logs only its name and route.
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { runMigrations } from "../server/db";

runMigrations();
const { onAppError } = await import("../server/app");

const logged: string[] = [];
const errSpy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
  logged.push(args.map((a) => (typeof a === "string" ? a : Bun.inspect(a))).join(" "));
});
afterAll(() => errSpy.mockRestore());

const SECRET = "SECRETPARAM-zz@windesheim.nl";
const app = new Hono()
  .get("/api/boom/:id", (c) => {
    throw new TypeError(`failed query params: ${c.req.param("id")} ${SECRET}`);
  })
  .get("/api/zod", () => {
    z.object({ a: z.string() }).parse({});
    return new Response();
  })
  .get("/api/teapot", () => {
    throw new HTTPException(418, { message: "short and stout" });
  });
app.onError(onAppError);

describe("onAppError", () => {
  test("an unexpected error is a bare 500 INTERNAL; the log has its name and route, not its message or the path's params", async () => {
    logged.length = 0;
    const r = await app.request(`/api/boom/${SECRET}`);
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "INTERNAL" });
    expect(logged).toEqual(["[error] TypeError at GET /api/boom/:id"]);
    expect(logged.join()).not.toContain("SECRETPARAM");
  });

  test("validation errors stay 400 VALIDATION", async () => {
    const r = await app.request("/api/zod");
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("VALIDATION");
  });

  test("an HTTPException answers with its own response", async () => {
    const r = await app.request("/api/teapot");
    expect(r.status).toBe(418);
    expect(await r.text()).toBe("short and stout");
  });
});
