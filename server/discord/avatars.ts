// Discord avatars as PNG data URIs for the pictures. A picture never waits more than 1.5 s
// for one: slow or failing lookups fall back to the initial circle (null).
import { getClient } from "./client";
import { linkForUser } from "./identity";
import type { Person } from "./scenes/types";

const TIMEOUT_MS = 1500;
const MAX_ENTRIES = 500;
const OK_TTL = 60 * 60_000;
const FAIL_TTL = 5 * 60_000;
const MAX_BYTES = 512 * 1024;

const cache = new Map<string, { value: string | null; expires: number }>();

const pending = new Map<string, Promise<string | null>>();

/** Forget everything (tests). */
export const clearAvatarCache = () => {
  cache.clear();
  pending.clear();
};
export const avatarCacheSize = () => cache.size;

export function discordIdOf(playerId: string): string | null {
  if (playerId.startsWith("discord:")) return playerId.slice("discord:".length) || null;
  try {
    return linkForUser(playerId)?.discordUserId ?? null;
  } catch {
    return null;
  }
}

const defaultAvatar = (id: string) => `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;

async function urlFor(id: string): Promise<string | null> {
  const client = getClient();
  // The bot is offline or starting: a miss, tried again after FAIL_TTL rather than an hour of the default avatar.
  if (!client) return null;
  const user = client.users.cache.get(id) ?? (await client.users.fetch(id));
  return user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${user.avatar}.png?size=128` : defaultAvatar(id);
}

async function load(id: string, signal: AbortSignal): Promise<string | null> {
  if (!/^\d{1,25}$/.test(id)) return null;
  const url = await urlFor(id);
  if (!url) return null;
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > MAX_BYTES) return null;
  return `data:image/png;base64,${buf.toString("base64")}`;
}

function remember(id: string, value: string | null) {
  cache.delete(id);
  cache.set(id, { value, expires: Date.now() + (value ? OK_TTL : FAIL_TTL) });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

export async function avatarDataUri(discordId: string | null): Promise<string | null> {
  if (!discordId) return null;
  const hit = cache.get(discordId);
  if (hit && hit.expires > Date.now()) {
    cache.delete(discordId); // refresh LRU position
    cache.set(discordId, hit);
    return hit.value;
  }
  const inflight = pending.get(discordId);
  if (inflight) return inflight;
  const p = fetchOnce(discordId).finally(() => pending.delete(discordId));
  pending.set(discordId, p);
  return p;
}

async function fetchOnce(discordId: string): Promise<string | null> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const value = await Promise.race([
    load(discordId, ctl.signal).catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        ctl.abort();
        resolve(null);
      }, TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  remember(discordId, value);
  return value;
}

export async function people(list: { id: string; name: string }[]): Promise<Person[]> {
  return Promise.all(list.map(async (p) => ({ id: p.id, name: p.name, avatar: await avatarDataUri(discordIdOf(p.id)) })));
}
