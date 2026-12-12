// Bot credentials and the on/off switch: setting row "discord". Secrets are AES-GCM encrypted
// (server/lib/crypto.ts) and never leave the server; env vars are fallbacks (e.g. k8s secrets).
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { decrypt, encrypt } from "../lib/crypto";

const KEY = "discord";

interface Stored {
  enabled?: boolean;
  /** Application (client) id: public. */
  clientId?: string;
  token?: string; // encrypted
  clientSecret?: string; // encrypted
  /** Hash of the last command set registered with Discord (skip re-registering unchanged). */
  commandsHash?: string;
  /** Bookkeeping of other one-time syncs with Discord (emoji manifest, banner, role metadata). */
  sync?: Record<string, unknown>;
}

function load(): Stored {
  const row = db.select({ value: schema.setting.value }).from(schema.setting).where(eq(schema.setting.key, KEY)).get();
  if (!row) return {};
  try {
    return JSON.parse(row.value) as Stored;
  } catch {
    return {};
  }
}

function save(s: Stored) {
  const value = JSON.stringify(s);
  db.insert(schema.setting)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.setting.key, set: { value, updatedAt: new Date() } })
    .run();
}

const dec = (v: string | undefined) => {
  if (!v) return undefined;
  try {
    return decrypt(v);
  } catch {
    return undefined; // APP_SECRET changed: treat as not set
  }
};

export interface DiscordConfig {
  enabled: boolean;
  clientId: string | undefined;
  token: string | undefined;
  clientSecret: string | undefined;
}

/** Effective config (server-side only: holds secrets). */
export function getDiscordConfig(): DiscordConfig {
  const s = load();
  return {
    enabled: !!s.enabled,
    clientId: s.clientId || process.env.DISCORD_CLIENT_ID || undefined,
    token: dec(s.token) || process.env.DISCORD_BOT_TOKEN || undefined,
    clientSecret: dec(s.clientSecret) || process.env.DISCORD_CLIENT_SECRET || undefined,
  };
}

/** What the admin page may see: never the secrets themselves. */
export function discordConfigPublic() {
  const c = getDiscordConfig();
  const s = load();
  return {
    enabled: c.enabled,
    clientId: c.clientId ?? "",
    hasToken: !!c.token,
    hasClientSecret: !!c.clientSecret,
    tokenFromEnv: !s.token && !!process.env.DISCORD_BOT_TOKEN,
  };
}

/** Patch the stored config. Empty string clears a secret; undefined keeps it. */
export function updateDiscordConfig(patch: { enabled?: boolean; clientId?: string; token?: string; clientSecret?: string }) {
  const s = load();
  if (patch.enabled !== undefined) s.enabled = patch.enabled;
  if (patch.clientId !== undefined) s.clientId = patch.clientId.trim() || undefined;
  if (patch.token !== undefined) s.token = patch.token.trim() ? encrypt(patch.token.trim()) : undefined;
  if (patch.clientSecret !== undefined) s.clientSecret = patch.clientSecret.trim() ? encrypt(patch.clientSecret.trim()) : undefined;
  if (patch.token !== undefined || patch.clientId !== undefined) delete s.commandsHash;
  save(s);
}

/** Sync bookkeeping by key (kept across config updates). */
export const getSync = <T>(key: string): T | undefined => load().sync?.[key] as T | undefined;
export function setSync(key: string, value: unknown) {
  const s = load();
  save({ ...s, sync: { ...s.sync, [key]: value } });
}

export const getCommandsHash = () => load().commandsHash;
export function setCommandsHash(hash: string) {
  save({ ...load(), commandsHash: hash });
}

/** The application id inside a bot token (its first segment, base64). */
export function clientIdFromToken(token: string): string | undefined {
  const first = token.split(".")[0];
  if (!first) return undefined;
  try {
    const id = Buffer.from(first, "base64").toString("utf8");
    return /^\d{15,22}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
