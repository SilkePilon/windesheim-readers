// One voice connection per server. A battle and a listening session never share it: whoever
// holds it ("owner") plays; others go without sound. Holders of the same owner kind in the
// same channel share it (a new battle started from "again" while the old one winds down);
// each holder calls release(), and the last one out leaves the channel. DAVE (end-to-end
// encryption, required since March 2026) is handled by @discordjs/voice with @snazzah/davey.
import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import type { Guild } from "discord.js";
import type { Readable } from "node:stream";
import { recordError } from "../events";
import { bufferStream, mp3FileStream, SFX, type SfxName } from "./pcm";

export type VoiceOwner = "battle" | "listen";

const voices = new Map<string, GuildVoice>();
/** Joins in flight per server: a second join waits for the first (no double connections). */
const joining = new Map<string, Promise<unknown>>();

export class GuildVoice {
  private player: AudioPlayer;
  private queue: (() => Readable)[] = [];
  private playing = false;
  private idleWaiters: (() => void)[] = [];
  private destroyed = false;
  private holders = 0;
  private destroyListeners = new Set<() => void>();

  private constructor(
    readonly guildId: string,
    readonly channelId: string,
    readonly owner: VoiceOwner,
    private connection: VoiceConnection,
  ) {
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on("error", (err) => recordError("voice player", err));
    this.player.on(AudioPlayerStatus.Idle, () => this.onIdle());
    connection.subscribe(this.player);
    connection.on("error", (err) => recordError("voice connection", err));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      // Moved or a network hiccup: give it 5 s to reconnect, else clean up.
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.destroy();
      }
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => this.destroy());
  }

  /** The current voice of a server, if any. */
  static of(guildId: string) {
    const v = voices.get(guildId);
    return v && !v.destroyed ? v : null;
  }

  /**
   * Join `channelId` for `owner` and hold the voice; call release() when done. Shares the
   * live voice when the same owner kind holds this channel. Null when the server's voice is
   * held elsewhere (another owner, or another channel) or joining fails.
   */
  static async join(guild: Guild, channelId: string, owner: VoiceOwner): Promise<GuildVoice | null> {
    const before = joining.get(guild.id) ?? Promise.resolve();
    const attempt = before.catch(() => {}).then(() => GuildVoice.joinNow(guild, channelId, owner));
    joining.set(guild.id, attempt);
    try {
      return await attempt;
    } finally {
      if (joining.get(guild.id) === attempt) joining.delete(guild.id);
    }
  }

  private static async joinNow(guild: Guild, channelId: string, owner: VoiceOwner): Promise<GuildVoice | null> {
    const current = GuildVoice.of(guild.id);
    if (current) {
      if (current.owner === owner && current.channelId === channelId) {
        current.holders++;
        return current;
      }
      if (current.holders > 0) return null;
      current.destroy();
    }
    const connection = joinVoiceChannel({
      channelId,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (err) {
      recordError("voice join", err);
      connection.destroy();
      return null;
    }
    const v = new GuildVoice(guild.id, channelId, owner, connection);
    v.holders = 1;
    voices.set(guild.id, v);
    return v;
  }

  /** This holder is done; the last one leaves the channel. */
  release() {
    this.holders = Math.max(0, this.holders - 1);
    if (this.holders === 0) this.destroy();
  }

  /** False once the connection is gone (kicked, disconnected, released). */
  get alive() {
    return !this.destroyed;
  }

  /** Called once when the connection goes away; returns the unsubscribe. */
  onDestroy(fn: () => void): () => void {
    if (this.destroyed) {
      fn();
      return () => {};
    }
    this.destroyListeners.add(fn);
    return () => this.destroyListeners.delete(fn);
  }

  get isPaused() {
    return this.player.state.status === AudioPlayerStatus.Paused;
  }
  get isBusy() {
    return this.playing;
  }

  private onIdle() {
    const next = this.queue.shift();
    if (next) return this.start(next);
    this.playing = false;
    for (const w of this.idleWaiters.splice(0)) w();
  }

  private start(make: () => Readable) {
    if (this.destroyed) return;
    this.playing = true;
    try {
      this.player.play(createAudioResource(make(), { inputType: StreamType.Raw }));
    } catch (err) {
      recordError("voice play", err);
      this.onIdle();
    }
  }

  /** Add a clip after whatever is playing. */
  enqueue(make: () => Readable) {
    if (this.destroyed) return;
    if (this.playing) this.queue.push(make);
    else this.start(make);
  }

  /** Stop what plays (and the queue) and play this now. */
  interrupt(make: () => Readable) {
    if (this.destroyed) return;
    this.queue = [];
    this.playing = true;
    this.start(make);
  }

  sfx(name: SfxName, mode: "queue" | "now" = "queue") {
    const make = () => bufferStream(SFX[name]());
    if (mode === "now") this.interrupt(make);
    else this.enqueue(make);
  }

  mp3(path: string, mode: "queue" | "now" = "queue") {
    const make = () => mp3FileStream(path);
    if (mode === "now") this.interrupt(make);
    else this.enqueue(make);
  }

  /** Resolves when the queue has played out (or right away when idle). */
  idle(): Promise<void> {
    if (!this.playing) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  pause() {
    this.player.pause(true);
  }
  resume() {
    this.player.unpause();
  }
  /** Stop playback and clear the queue (the connection stays). */
  stop() {
    this.queue = [];
    this.player.stop(true);
  }

  /** Leave now, for every holder (the bot stopping, the connection lost). */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.queue = [];
    try {
      this.player.stop(true);
    } catch {
      /* already stopped */
    }
    try {
      this.connection.destroy();
    } catch {
      /* already destroyed */
    }
    if (voices.get(this.guildId) === this) voices.delete(this.guildId);
    for (const w of this.idleWaiters.splice(0)) w();
    for (const fn of [...this.destroyListeners]) {
      try {
        fn();
      } catch (err) {
        recordError("voice destroy listener", err);
      }
    }
    this.destroyListeners.clear();
  }
}

/** Leave every voice channel (bot stopping). */
export function destroyAllVoices() {
  for (const v of [...voices.values()]) v.destroy();
}

export const activeVoices = () => [...voices.values()].map((v) => ({ guildId: v.guildId, channelId: v.channelId, owner: v.owner }));
