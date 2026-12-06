import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeHubMessage } from "../server/lib/dpd/msgpack-hub";
import { decodeRenderBatch } from "../server/lib/dpd/render-batch";
import { BlazorDom } from "../server/lib/dpd/dom";
import { DpdError, parseKmTable } from "../server/lib/dpd/index";
import { devFakeDpd } from "../server/lib/dpd/dev-fake";
import session from "./fixtures/dpd/session.json";
import kms from "./fixtures/dpd/kms.json";

const LINK = "https://dpd.hbo-ict.org/auth/magic-login?token=";

/** Which client `dpdClient` is in a fresh server process with this env. */
async function clientIn(nodeEnv: string): Promise<{ fake: boolean; real: boolean; dpdFake: boolean }> {
  const dir = mkdtempSync(join(tmpdir(), "wr-dpd-fake-"));
  try {
    const script = `
      const { env } = await import("./server/env");
      const { dpdClient } = await import("./server/lib/dpd-import");
      const dpd = await import("./server/lib/dpd");
      const { devFakeDpd } = await import("./server/lib/dpd/dev-fake");
      console.log(JSON.stringify({
        dpdFake: env.dpdFake,
        real: dpdClient.fetchDpdResults === dpd.fetchDpdResults && dpdClient.requestDpdLink === dpd.requestDpdLink,
        fake: dpdClient.fetchDpdResults === devFakeDpd.fetchDpdResults,
      }));`;
    const proc = Bun.spawn(["bun", "-e", script], {
      cwd: join(import.meta.dir, ".."),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: nodeEnv,
        DPD_FAKE: "1",
        APP_SECRET: "test-secret-test-secret-test-secret-0000",
        DATABASE_PATH: join(dir, "app.db"),
        UPLOAD_DIR: join(dir, "uploads"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (code !== 0) throw new Error(`exit ${code}: ${await new Response(proc.stderr).text()}`);
    return JSON.parse(out.trim().split("\n").pop()!);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("DPD_FAKE", () => {
  test("is never used in production, even with DPD_FAKE=1", async () => {
    expect(await clientIn("production")).toEqual({ dpdFake: false, real: true, fake: false });
  });

  test("replaces DPD outside production with DPD_FAKE=1", async () => {
    expect(await clientIn("development")).toEqual({ dpdFake: true, real: false, fake: true });
  });

  test("the fixture is the real parser's output for the recorded session", () => {
    const dom = new BlazorDom();
    for (const f of session.frames) {
      if (f.kind !== "binary" || f.dir !== "in") continue;
      const m = decodeHubMessage(new Uint8Array(Buffer.from(f.base64, "base64")));
      if (m.type !== 1) continue;
      if (m.target === "JS.AttachComponent") dom.attachRootComponent(m.args[0] as number);
      if (m.target === "JS.RenderBatch") dom.applyBatch(decodeRenderBatch(m.args[1] as Uint8Array));
    }
    expect(parseKmTable(dom.root)).toEqual(kms as never);
  });

  test("an import returns a copy of the fixture", async () => {
    const got = await devFakeDpd.fetchDpdResults(`${LINK}anything`);
    expect(got).toEqual(kms as never);
    got[0]!.km = 99;
    expect((await devFakeDpd.fetchDpdResults(`${LINK}again`))[0]!.km).toBe(1);
    await devFakeDpd.requestDpdLink("a.b@windesheim.nl");
  });

  test("special tokens simulate DPD's errors", async () => {
    for (const kind of ["expired", "unavailable", "changed"]) {
      const err = await devFakeDpd.fetchDpdResults(`${LINK}x-${kind}-y`).catch((e) => e);
      expect(err).toBeInstanceOf(DpdError);
      expect((err as DpdError).kind).toBe(kind);
    }
  });
});
