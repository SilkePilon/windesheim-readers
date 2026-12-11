// Per-interaction context: who (linked or guest), which language, which server.
import type { Interaction } from "discord.js";
import { copy, locOf, type Copy, type Loc } from "./i18n";
import { identify, type Identity } from "./identity";
import { guildSettings } from "./guilds";

export interface Ctx {
  me: Identity;
  /** The person's own language. */
  loc: Loc;
  c: Copy;
  guildId: string | null;
  /** The server's language for shared messages (DMs: the person's). */
  guildLoc: Loc;
}

export function ctxOf(i: Interaction): Ctx {
  const me = identify(i.user);
  const loc = me.locale ?? locOf(i.locale);
  const guildId = i.inGuild() ? i.guildId : null;
  const guildLoc = guildId ? guildSettings(guildId).locale : loc;
  return { me, loc, c: copy(loc), guildId, guildLoc };
}

/** In-memory sessions with a time-to-live (quiz, flashcards). */
export class SessionStore<T extends { createdAt: number }> {
  private map = new Map<string, T>();
  private n = 0;
  constructor(private readonly ttlMs: number) {
    setInterval(() => this.sweep(), 60_000).unref?.();
  }
  create(value: T) {
    const id = `${Date.now().toString(36)}${(this.n++ % 1296).toString(36)}`;
    this.map.set(id, value);
    return id;
  }
  get(id: string) {
    const v = this.map.get(id);
    if (!v) return null;
    if (Date.now() - v.createdAt > this.ttlMs) {
      this.map.delete(id);
      return null;
    }
    return v;
  }
  delete(id: string) {
    this.map.delete(id);
  }
  private sweep() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [k, v] of this.map) if (v.createdAt < cutoff) this.map.delete(k);
  }
  get size() {
    return this.map.size;
  }
}
