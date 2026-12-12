// Uploads our icons as application emojis, once per start. Failures are recorded and leave
// the Unicode fallbacks in place; the bot never waits on this.
import type { Client } from "discord.js";
import { getSync, setSync } from "../config";
import { recordError } from "../events";
import { setEmojiIds } from "./index";
import { iconHash, renderIcons } from "./icons";

export const EMOJI_PREFIXES = ["wr_", "wb_"];
const isOurs = (name: string) => EMOJI_PREFIXES.some((p) => name.startsWith(p));

/**
 * What to do to bring the remote application emojis in line with the local icons.
 * `local`/`stored` map name → content hash. `upload`: names missing remotely; `replace`:
 * remote emojis whose icon changed (delete, then upload again under the same name);
 * `ids`: name → id of the remote emojis that are already up to date. Emojis without our
 * prefixes are ignored.
 */
export function planEmojiSync(local: Record<string, string>, remote: { id: string; name: string }[], stored: Record<string, string> | undefined) {
  const ids: Record<string, string> = {};
  const replace: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const r of remote) {
    if (!isOurs(r.name) || !(r.name in local) || seen.has(r.name)) continue;
    seen.add(r.name);
    if (stored?.[r.name] === local[r.name]) ids[r.name] = r.id;
    else replace.push({ id: r.id, name: r.name });
  }
  const upload = Object.keys(local).filter((n) => !seen.has(n));
  return { upload, replace, ids };
}

let running: Promise<void> | null = null;

/** One sync at a time: a call while one runs gets the same promise. */
export function syncEmojis(client: Client): Promise<void> {
  if (running) return running;
  const run = runSync(client).finally(() => {
    if (running === run) running = null;
  });
  running = run;
  return run;
}

async function runSync(client: Client) {
  try {
    const emojis = client.application?.emojis;
    if (!emojis) return;
    const pngs = renderIcons();
    const local = Object.fromEntries(Object.entries(pngs).map(([n, png]) => [n, iconHash(png)]));
    const remote = [...(await emojis.fetch()).values()].map((e) => ({ id: e.id as string, name: e.name as string }));
    const plan = planEmojiSync(local, remote, getSync<Record<string, string>>("emoji"));
    const ids = { ...plan.ids };
    // Messages use only emojis that are up to date: one about to be replaced (or gone) shows its
    // Unicode fallback until its new upload is in.
    setEmojiIds(ids);
    const failed = new Set<string>();
    // Stored after every upload, so a restart half-way does not replace what is already up.
    const save = () => setSync("emoji", Object.fromEntries(Object.keys(ids).map((n) => [n, local[n]!])));
    const make = async (name: string) => {
      try {
        ids[name] = (await emojis.create({ attachment: pngs[name]!, name })).id;
      } catch (err) {
        failed.add(name);
        recordError(`emoji ${name}`, err);
        return;
      }
      setEmojiIds(ids);
      save();
    };
    for (const r of plan.replace) {
      try {
        await emojis.delete(r.id);
      } catch (err) {
        failed.add(r.name);
        recordError(`emoji ${r.name}`, err);
        continue;
      }
      await make(r.name);
    }
    for (const name of plan.upload) await make(name);
    setEmojiIds(ids);
    save();
    if (plan.upload.length || plan.replace.length) console.log(`[discord] emoji: ${plan.upload.length} new, ${plan.replace.length} replaced, ${failed.size} failed`);
  } catch (err) {
    recordError("emoji", err);
  }
}
