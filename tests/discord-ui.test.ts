import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { runMigrations } from "../server/db";
import { getSync, setSync } from "../server/discord/config";

runMigrations();
const { emo, setEmojiIds } = await import("../server/discord/emoji");
const { planEmojiSync, syncEmojis } = await import("../server/discord/emoji/sync");
const { renderIcons, iconHash } = await import("../server/discord/emoji/icons");
const { avatarDataUri, clearAvatarCache, avatarCacheSize, discordIdOf } = await import("../server/discord/avatars");
const { setClient } = await import("../server/discord/client");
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

  const fakeClient = (o: { remote?: { id: string; name: string }[]; failCreate?: string[]; failDelete?: string[]; delay?: number } = {}) => {
    const created: string[] = [];
    const deleted: string[] = [];
    let fetches = 0;
    const emojis = {
      fetch: async () => {
        fetches++;
        if (o.delay) await new Promise((r) => setTimeout(r, o.delay));
        return new Map((o.remote ?? []).map((r) => [r.id, r]));
      },
      create: async ({ name }: { name: string }) => {
        if (o.failCreate?.includes(name)) throw new Error("name clash");
        created.push(name);
        return { id: `id_${name}` };
      },
      delete: async (id: string) => {
        if (o.failDelete?.includes(id)) throw new Error("cannot delete");
        deleted.push(id);
      },
    };
    return { client: { application: { emojis } } as never, created, deleted, fetches: () => fetches };
  };

  test("syncEmojis uploads everything on a fresh app and stores the manifest", async () => {
    setEmojiIds({});
    const f = fakeClient();
    await syncEmojis(f.client);
    expect(f.created).toHaveLength(46);
    expect(emo.txt("correct")).toBe("<:wr_correct:id_wr_correct>");
    const manifest = getSync<Record<string, string>>("emoji")!;
    expect(Object.keys(manifest)).toHaveLength(46);
    // Second start: nothing to do.
    const g = fakeClient({ remote: Object.keys(manifest).map((name) => ({ id: `id_${name}`, name })) });
    await syncEmojis(g.client);
    expect(g.created).toHaveLength(0);
    expect(g.deleted).toHaveLength(0);
    setEmojiIds({});
  });

  test("a failed create is left out of the manifest and retried next start; a failed delete does not stop the rest", async () => {
    setEmojiIds({});
    const stale = { wr_wrong: "stale", wr_xp: "stale" };
    setSync("emoji", stale);
    const f = fakeClient({
      remote: [{ id: "r1", name: "wr_wrong" }, { id: "r2", name: "wr_xp" }],
      failCreate: ["wr_correct"],
      failDelete: ["r1"],
    });
    await syncEmojis(f.client);
    const manifest = getSync<Record<string, string>>("emoji")!;
    expect(manifest.wr_correct).toBeUndefined(); // create failed
    expect(manifest.wr_wrong).toBeUndefined(); // delete failed
    expect(f.deleted).toEqual(["r2"]);
    expect(f.created).toContain("wr_xp"); // replaced after its delete
    expect(f.created).toContain("wb_stop"); // later uploads still happened
    expect(manifest.wr_xp).toBeDefined();
    expect(emo.txt("correct")).toBe("✅");
    expect(emo.txt("xp")).toBe("<:wr_xp:id_wr_xp>");
    // Next start retries the missing one.
    const g = fakeClient({ remote: Object.keys(manifest).map((name) => ({ id: `id_${name}`, name })).concat([{ id: "r1", name: "wr_wrong" }]) });
    await syncEmojis(g.client);
    expect(g.created).toContain("wr_correct");
    setEmojiIds({});
  });

  test("a sync cut off half-way keeps what it uploaded: the next start does not replace those", async () => {
    setEmojiIds({});
    setSync("emoji", undefined);
    const created: string[] = [];
    let calls = 0;
    let atEleventh!: () => void;
    const reached = new Promise<void>((r) => (atEleventh = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const emojis = {
      fetch: async () => new Map(),
      // The 11th upload hangs, as when the bot restarts there.
      create: async ({ name }: { name: string }) => {
        if (++calls === 11) {
          atEleventh();
          await gate;
        }
        created.push(name);
        return { id: `id_${name}` };
      },
      delete: async () => {},
    };
    const run = syncEmojis({ application: { emojis } } as never);
    try {
      await reached;
      expect(created).toHaveLength(10);
      // What the next start would find: those ten on Discord, and the stored manifest.
      const local = Object.fromEntries(Object.entries(renderIcons()).map(([n, png]) => [n, iconHash(png)]));
      const plan = planEmojiSync(local, created.map((name) => ({ id: `id_${name}`, name })), getSync<Record<string, string>>("emoji"));
      expect(plan.replace).toEqual([]);
      expect(Object.keys(plan.ids).sort()).toEqual([...created].sort());
      expect(plan.upload).toHaveLength(46 - 10);
    } finally {
      release();
      await run;
    }
    expect(Object.keys(getSync<Record<string, string>>("emoji")!)).toHaveLength(46);
    setEmojiIds({});
  });

  test("a changed emoji shows its Unicode fallback while it is replaced; its new id is used right after its upload", async () => {
    const local = Object.fromEntries(Object.entries(renderIcons()).map(([n, png]) => [n, iconHash(png)]));
    // Everything is on Discord and in use, but the icons of wr_correct and wr_wrong changed.
    setSync("emoji", { ...local, wr_correct: "stale", wr_wrong: "stale" });
    const remote = ["wr_correct", "wr_wrong", ...Object.keys(local).filter((n) => n !== "wr_correct" && n !== "wr_wrong")].map((name) => ({ id: `old_${name}`, name }));
    setEmojiIds(Object.fromEntries(remote.map((r) => [r.name, r.id])));
    const seen: Record<string, { correct: string; wrong: string; xp: string }> = {};
    const emojis = {
      fetch: async () => new Map(remote.map((r) => [r.id, r])),
      // What a message built at that moment would use.
      delete: async (id: string) => void (seen[id] = { correct: emo.txt("correct"), wrong: emo.txt("wrong"), xp: emo.txt("xp") }),
      create: async ({ name }: { name: string }) => ({ id: `new_${name}` }),
    };
    try {
      await syncEmojis({ application: { emojis } } as never);
      expect(Object.keys(seen)).toEqual(["old_wr_correct", "old_wr_wrong"]);
      // While wr_correct is deleted: its fallback; the emojis that stay keep their ids.
      expect(seen.old_wr_correct).toEqual({ correct: "✅", wrong: "❌", xp: "<:wr_xp:old_wr_xp>" });
      // wr_correct's new id is used as soon as it is up, before the rest of the sync.
      expect(seen.old_wr_wrong).toEqual({ correct: "<:wr_correct:new_wr_correct>", wrong: "❌", xp: "<:wr_xp:old_wr_xp>" });
      expect(emo.txt("wrong")).toBe("<:wr_wrong:new_wr_wrong>");
    } finally {
      setEmojiIds({});
    }
  });

  test("two syncs at once share one run", async () => {
    setEmojiIds({});
    const f = fakeClient({ delay: 30 });
    const a = syncEmojis(f.client);
    const b = syncEmojis(f.client);
    expect(b).toBe(a);
    await Promise.all([a, b]);
    expect(f.fetches()).toBe(1);
    await syncEmojis(f.client); // after it finished a new run is allowed
    expect(f.fetches()).toBe(2);
    setEmojiIds({});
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
  // The bot is online; nobody has an own avatar, so Discord's default one is downloaded.
  const bot = { users: { cache: new Map(), fetch: async () => ({ avatar: null }) } };
  beforeEach(() => setClient(bot as never));
  afterEach(() => {
    globalThis.fetch = realFetch;
    setClient(null);
    clearAvatarCache();
  });

  test("while the bot is offline nothing is downloaded, and the miss is tried again after 5 minutes", async () => {
    let calls = 0;
    globalThis.fetch = (async () => (calls++, new Response(new Uint8Array([7])))) as unknown as typeof fetch;
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      setClient(null);
      expect(await avatarDataUri("8181")).toBeNull();
      expect(calls).toBe(0);
      setClient(bot as never);
      now += 6 * 60_000;
      expect(await avatarDataUri("8181")).not.toBeNull();
      expect(calls).toBe(1);
    } finally {
      Date.now = realNow;
    }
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

  test("concurrent misses for one id share a single fetch", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(new Uint8Array([1, 2, 3]));
    }) as unknown as typeof fetch;
    const [a, b] = await Promise.all([avatarDataUri("7171"), avatarDataUri("7171")]);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(calls).toBe(1);
  });

  test("the cache holds at most 500 entries and entries expire", async () => {
    globalThis.fetch = (async () => new Response(new Uint8Array([9]))) as unknown as typeof fetch;
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      for (let i = 0; i < 505; i++) await avatarDataUri(String(100000 + i));
      expect(avatarCacheSize()).toBe(500);
      let calls = 0;
      globalThis.fetch = (async () => (calls++, new Response(new Uint8Array([9])))) as unknown as typeof fetch;
      await avatarDataUri("100504"); // newest: still cached
      expect(calls).toBe(0);
      await avatarDataUri("100000"); // oldest: evicted
      expect(calls).toBe(1);
      now += 61 * 60_000; // past the 1 h lifetime
      await avatarDataUri("100504");
      expect(calls).toBe(2);
      // failures live only 5 minutes
      globalThis.fetch = (async () => (calls++, new Response("x", { status: 404 }))) as unknown as typeof fetch;
      await avatarDataUri("200000");
      now += 4 * 60_000;
      await avatarDataUri("200000");
      expect(calls).toBe(3);
      now += 2 * 60_000;
      await avatarDataUri("200000");
      expect(calls).toBe(4);
    } finally {
      Date.now = realNow;
    }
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

  test("an unrelated 400 does not switch the cheap path off", async () => {
    resetEditKeep();
    const bad = () => Object.assign(new Error("bad"), { status: 400 });
    // The re-upload fails too: the problem is not the reference.
    await expect(editKeep(async () => Promise.reject(bad()), scene, {})).rejects.toThrow("bad");
    const calls: any[] = [];
    await editKeep(async (p) => (calls.push(p), reply(true)), scene, {});
    expect(calls).toHaveLength(1);
    expect(calls[0].files).toBeUndefined();
    // Same when the retry fails after an unresolved reply.
    resetEditKeep();
    let n = 0;
    await expect(editKeep(async () => (++n === 1 ? reply(false) : Promise.reject(bad())), scene, {})).rejects.toThrow("bad");
    const again: any[] = [];
    await editKeep(async (p) => (again.push(p), reply(true)), scene, {});
    expect(again[0].files).toBeUndefined();
  });

  test("a message without the picture gets it uploaded, and that does not switch the cheap path off", async () => {
    resetEditKeep();
    // An old post: text and buttons only. Discord refuses a gallery pointing at a picture it lacks.
    const calls: any[] = [];
    const edit = async (p: any) => {
      calls.push(p);
      if (!p.files) throw Object.assign(new Error("Invalid Form Body"), { status: 400 });
      return reply(true);
    };
    await editKeep(edit, scene, { blocks: ["a"] }, { attachments: new Map() });
    expect(calls).toHaveLength(1);
    expect(calls[0].files).toHaveLength(1);
    // That proved nothing about Discord: a message that has the picture still gets the cheap edit.
    const next: any[] = [];
    await editKeep(async (p) => (next.push(p), reply(true)), scene, { blocks: ["b"] }, { attachments: new Map([["9", { name: "scene.png" }]]) });
    expect(next).toHaveLength(1);
    expect(next[0].files).toBeUndefined();
    resetEditKeep();
  });

  test("sceneMessage and sceneEdit keep the text within 4000 characters, clipping the last blocks first", () => {
    const blocks = ["a".repeat(1500), "b".repeat(1500), "c".repeat(1500), "d".repeat(300)];
    for (const p of [sceneMessage({ scene, blocks }), sceneEdit({ scene, blocks })]) {
      const texts = json(p as never).filter((x) => x.type === 10).map((x) => x.content as string);
      expect(texts.reduce((n, t) => n + t.length, 0)).toBeLessThanOrEqual(4000);
      expect(texts[0]).toBe(blocks[0]!);
      expect(texts[1]).toBe(blocks[1]!);
      expect(texts.at(-1)!.endsWith("…")).toBe(true);
    }
    const short = json(sceneMessage({ scene, blocks: ["x", "y"] }) as never).filter((x) => x.type === 10);
    expect(short.map((x) => x.content)).toEqual(["x", "y"]);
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

  test("clip never cuts an emoji in half", () => {
    // "😀" is two UTF-16 units: a cut between them would leave half an emoji.
    expect(ui.clip("ab😀cd", 4)).toBe("ab…");
    expect(ui.clip("ab😀cd", 5)).toBe("ab😀…");
    expect(ui.clip("abcdef", 4)).toBe("abc…");
    expect(ui.clip("abc", 3)).toBe("abc");
    // Message text clips the same way.
    const text = json(sceneMessage({ scene: null, blocks: [`${"x".repeat(3898)}😀 and more`] }) as never).find((x) => x.type === 10)!.content as string;
    expect(text).toBe(`${"x".repeat(3898)}…`);
  });
});

describe("deliver", async () => {
  const { deliver } = await import("../server/discord/handlers/deliver");
  const fake = (createdTimestamp?: number) => {
    const calls: string[] = [];
    const call = (name: string) => async () => void calls.push(name);
    const i = { createdTimestamp, update: call("update"), reply: call("reply"), deferUpdate: call("deferUpdate"), deferReply: call("deferReply"), editReply: call("editReply") };
    return { i: i as never, calls };
  };
  const render = (ms: number) => () => new Promise<{ scene: null; blocks: string[] }>((r) => setTimeout(() => r({ scene: null, blocks: ["x"] }), ms));

  test("a quick render is sent with one call", async () => {
    const f = fake(Date.now());
    await deliver(f.i, "reply", render(20));
    expect(f.calls).toEqual(["reply"]);
  });

  test("time before deliver counts: a click that arrived 2.4 s ago is acknowledged first", async () => {
    const f = fake(Date.now() - 2_400);
    await deliver(f.i, "update", render(400));
    expect(f.calls).toEqual(["deferUpdate", "editReply"]);
  });

  test("a clock that is off never leaves less than 2.5 s", async () => {
    // The interaction seems to come from the future: the full 2.5 s, as without a timestamp.
    for (const f of [fake(Date.now() + 60_000), fake()]) {
      await deliver(f.i, "update", render(300));
      expect(f.calls).toEqual(["update"]);
    }
  });
});
