import { afterEach, describe, expect, test } from "bun:test";
import { runMigrations } from "../server/db";

runMigrations();
const { emo, setEmojiIds } = await import("../server/discord/emoji");
const { planEmojiSync, syncEmojis } = await import("../server/discord/emoji/sync");
const { renderIcons, iconHash } = await import("../server/discord/emoji/icons");
const { avatarDataUri, clearAvatarCache, discordIdOf } = await import("../server/discord/avatars");
const ui = await import("../server/discord/ui");
const { sceneMessage, sceneEdit, editKeep, resetEditKeep, cmd, setCommandIds, note, line, row, button } = ui;

const scene = { png: Buffer.from([1, 2, 3]), name: "scene.png", alt: "A question with four options" };

/** Nested component count of a message payload. */
const count = (c: unknown): number => {
  const j = c as { components?: unknown[]; accessory?: unknown; items?: unknown[] };
  return 1 + (j.components ?? []).reduce<number>((n, x) => n + count(x), 0) + (j.accessory ? 1 : 0);
};
const json = (p: { components: { toJSON(): unknown }[] }) => p.components.map((c) => c.toJSON() as Record<string, any>);

describe("emoji sync", () => {
  test("planEmojiSync uploads new icons, replaces changed ones and keeps the rest", () => {
    const plan = planEmojiSync(
      { wr_a: "h1", wr_b: "h2", wr_c: "h3", wb_d: "h4" },
      [
        { id: "1", name: "wr_a" },
        { id: "2", name: "wr_b" },
        { id: "9", name: "party" }, // not ours: ignored
        { id: "8", name: "wr_old" }, // ours but no longer drawn: left alone
      ],
      { wr_a: "h1", wr_b: "old" },
    );
    expect(plan.upload.sort()).toEqual(["wb_d", "wr_c"]);
    expect(plan.replace).toEqual([{ id: "2", name: "wr_b" }]);
    expect(plan.ids).toEqual({ wr_a: "1" });
  });

  test("without a stored manifest existing emojis are replaced, not trusted", () => {
    const plan = planEmojiSync({ wr_a: "h1" }, [{ id: "1", name: "wr_a" }], undefined);
    expect(plan.replace).toEqual([{ id: "1", name: "wr_a" }]);
  });

  test("emo falls back to Unicode before sync and after a failed sync", async () => {
    setEmojiIds({});
    expect(emo.txt("correct")).toBe("✅");
    expect(emo.btn("stop")).toEqual({ name: "⏹️" });
    expect(emo.shapeTxt("star")).toBe("⭐");
    expect(emo.shapeBtn("circle")).toEqual({ name: "🟡" });
    const broken = { application: { emojis: { fetch: async () => Promise.reject(new Error("rate limited")) } } };
    await syncEmojis(broken as never); // must not throw
    expect(emo.txt("correct")).toBe("✅");
    expect(emo.btn("stop")).toEqual({ name: "⏹️" });
  });

  test("emo uses the uploaded emojis once known", () => {
    setEmojiIds({ wr_correct: "11", wb_stop: "22", wr_star: "33", wb_triangle: "44" });
    expect(emo.txt("correct")).toBe("<:wr_correct:11>");
    expect(emo.btn("stop")).toEqual({ id: "22", name: "wb_stop" });
    expect(emo.shapeTxt("star")).toBe("<:wr_star:33>");
    expect(emo.shapeBtn("triangle")).toEqual({ id: "44", name: "wb_triangle" });
    expect(emo.txt("xp")).toBe("✨");
    setEmojiIds({});
  });

  test("every icon renders a 128×128 PNG", () => {
    const icons = renderIcons();
    const names = Object.keys(icons);
    expect(names.length).toBe(20 + 14 + 12);
    for (const name of names) {
      const png = icons[name]!;
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect(png.readUInt32BE(16)).toBe(128);
      expect(png.readUInt32BE(20)).toBe(128);
      expect(name).toMatch(/^w[rb]_[A-Za-z0-9_]{2,}$/);
    }
    expect(iconHash(icons.wr_correct!)).not.toBe(iconHash(icons.wr_wrong!));
  });
});

describe("avatars", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    clearAvatarCache();
  });

  test("discordIdOf reads guest ids and gives up on unknown users", () => {
    expect(discordIdOf("discord:123")).toBe("123");
    expect(discordIdOf("nobody-here")).toBeNull();
  });

  test("avatarDataUri gives up after 1.5 s", async () => {
    globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
    const t = Date.now();
    expect(await avatarDataUri("4242")).toBeNull();
    expect(Date.now() - t).toBeLessThan(2000);
  });

  test("avatar cache returns the same data URI without a second fetch", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(new Uint8Array([137, 80, 78, 71]));
    }) as unknown as typeof fetch;
    const a = await avatarDataUri("5151");
    expect(a).toBe(`data:image/png;base64,${Buffer.from([137, 80, 78, 71]).toString("base64")}`);
    expect(await avatarDataUri("5151")).toBe(a);
    expect(calls).toBe(1);
  });

  test("a failing fetch is cached as null", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    expect(await avatarDataUri("6161")).toBeNull();
    expect(await avatarDataUri("6161")).toBeNull();
    expect(calls).toBe(1);
    expect(await avatarDataUri(null)).toBeNull();
  });
});

describe("picture messages", () => {
  test("sceneMessage puts the picture first with its alt text", () => {
    const rows = [row(button("wr:x:a", "A"), button("wr:x:b", "B"))];
    const p = sceneMessage({ scene, blocks: ["-# one line", "> quote"], rows });
    const c = json(p as never);
    expect(c[0]!.type).toBe(12);
    expect(c[0]!.items[0].description).toBe(scene.alt);
    expect(c[0]!.items[0].media.url).toBe("attachment://scene.png");
    expect(c.map((x) => x.type)).toEqual([12, 10, 10, 1]);
    expect(p.flags & (1 << 15)).toBeTruthy();
    expect(p.flags & (1 << 6)).toBeFalsy();
    expect(p.files[0]!.name).toBe("scene.png");
    expect(p.allowedMentions).toEqual({ parse: [] });
    expect(c.reduce((n, x) => n + count(x), 0)).toBeLessThanOrEqual(40);
    expect(sceneMessage({ scene }, { ephemeral: true }).flags & (1 << 6)).toBeTruthy();
  });

  test("sceneMessage without a scene has no picture and no files", () => {
    const p = sceneMessage({ scene: null, blocks: ["hi"] });
    expect(json(p as never).map((x) => x.type)).toEqual([10]);
    expect(p.files).toEqual([]);
  });

  test("sceneEdit replaces the picture", () => {
    const p = sceneEdit({ scene, blocks: ["x"] });
    expect(p.attachments).toEqual([]);
    expect(p.files).toHaveLength(1);
    expect(p.flags & (1 << 15)).toBeTruthy();
  });

  const reply = (resolved: boolean) =>
    ({
      components: [{ toJSON: () => ({ type: 12, items: [{ media: resolved ? { url: "attachment://scene.png", attachment_id: "77" } : { url: "attachment://scene.png" } }] }) }],
    }) as never;

  test("editKeep keeps the picture when the reference resolves", async () => {
    resetEditKeep();
    const calls: any[] = [];
    await editKeep(async (p) => (calls.push(p), reply(true)), scene, { blocks: ["new text"] });
    expect(calls).toHaveLength(1);
    expect(calls[0].files).toBeUndefined();
    expect(calls[0].attachments).toBeUndefined();
    expect(json(calls[0])[0]!.items[0].media.url).toBe("attachment://scene.png");
  });

  test("editKeep re-uploads when Discord drops the reference", async () => {
    resetEditKeep();
    const calls: any[] = [];
    const replies = [reply(false), reply(true)];
    const edit = async (p: unknown) => (calls.push(p), replies[Math.min(calls.length - 1, 1)]!);
    await editKeep(edit, scene, { blocks: ["a"] });
    expect(calls).toHaveLength(2);
    expect(calls[0].files).toBeUndefined();
    expect(calls[1].files).toHaveLength(1);
    expect(calls[1].attachments).toEqual([]);
    await editKeep(edit, scene, { blocks: ["b"] });
    expect(calls).toHaveLength(3);
    expect(calls[2].files).toHaveLength(1);
    resetEditKeep();
  });

  test("editKeep re-uploads after a 400 and rethrows other errors", async () => {
    resetEditKeep();
    const calls: any[] = [];
    await editKeep(
      async (p) => {
        calls.push(p);
        if (calls.length === 1) throw Object.assign(new Error("bad"), { status: 400 });
        return reply(true);
      },
      scene,
      {},
    );
    expect(calls[1].files).toHaveLength(1);
    resetEditKeep();
    await expect(editKeep(async () => Promise.reject(Object.assign(new Error("gone"), { status: 404 })), scene, {})).rejects.toThrow("gone");
  });
});

describe("small helpers", () => {
  test("cmd() mentions known commands and falls back to code", () => {
    setCommandIds([]);
    expect(cmd("battle")).toBe("`/battle`");
    setCommandIds([{ id: "123", name: "battle" }]);
    expect(cmd("battle")).toBe("</battle:123>");
    expect(cmd("battle start")).toBe("</battle start:123>");
    expect(cmd("nope")).toBe("`/nope`");
    setCommandIds([]);
  });

  test("line drops empty parts and is empty when nothing is left", () => {
    expect(line("a", null, "b", false, undefined, "")).toBe("-# a · b");
    expect(line(null, "")).toBe("");
  });

  test("note is a plain message led by an icon", () => {
    setEmojiIds({});
    expect(note("correct", "Klaar").content).toBe("✅ Klaar");
    expect(note("wrong", "Oeps", { ephemeral: true }).flags & (1 << 6)).toBeTruthy();
  });
});
