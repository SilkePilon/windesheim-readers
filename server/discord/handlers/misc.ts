// The smaller commands: /link, /unlink, /profile, /leaderboard, /kennismeting, /lesson, /help, /play.
import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../../db";
import { kmView } from "../../lib/km";
import { startOfWeek } from "../../lib/time";
import { displayName } from "../../middleware";
import { LEVEL_TITLES, levelFromXp, levelTitleIndex } from "../../../shared/game";
import type { Ctx } from "../context";
import { scopedLesson } from "../guilds";
import { createLinkCode, formatCode, LINK_CODE_TTL_MS, linkedUser, normalizeCode, unlinkDiscord } from "../identity";
import { getClient } from "../client";
import { copy, type Loc } from "../i18n";
import { logEvent, recordError } from "../events";
import { people } from "../avatars";
import { emo } from "../emoji";
import type { Scene } from "../scenes";
import { bannerScene, kmScene, leaderboardScene, lessonScene, linkedScene, profileScene } from "../scenes";
import { ButtonStyle, button, cid, clip, cmd, line, linkButton, md, note, row, sceneEdit, sceneMessage, siteUrl } from "../ui";

const SITE_NAME = "Windesheim Readers";

/** A one-line reply with a single icon, only the person sees it. */
const say = (i: ChatInputCommandInteraction | ButtonInteraction, icon: Parameters<typeof note>[0], msg: string) => i.reply(note(icon, msg, { ephemeral: true }));

const discordName = (u: { globalName?: string | null; username: string }) => (u.globalName || u.username).slice(0, 40);
const dayMonth = (d: Date, loc: Loc, weekday = false) =>
  new Intl.DateTimeFormat(loc === "nl" ? "nl-NL" : "en-GB", { ...(weekday ? { weekday: "short" as const } : {}), day: "numeric", month: "short", timeZone: "Europe/Amsterdam" })
    .format(d)
    .replace(/\./g, "");

// ---------- linking ----------

/**
 * The /link reply waiting for its code to be confirmed on the site, so the bot can turn that
 * same (ephemeral) message into "linked!" the moment it happens. Interaction tokens last 15
 * minutes and a code 10, so the reply is always still editable; after a restart we DM instead.
 */
const pendingLinks = new Map<string, { i: ChatInputCommandInteraction | ButtonInteraction; loc: Loc; at: number }>();
const REPLY_EDITABLE_MS = 14 * 60_000;
/** How many /link replies wait for their code (tests). */
export const pendingLinkCount = () => pendingLinks.size;

const linkedRows = (c: ReturnType<typeof copy>) => [
  row(
    button(cid("quiz", "start"), c.link.quiz, ButtonStyle.Primary, { emoji: emo.btn("brain") }),
    button(cid("cards", "start", "-"), c.link.cards, ButtonStyle.Secondary, { emoji: emo.btn("flip") }),
    linkButton(siteUrl("/profile"), c.link.profile),
  ),
];

/** The "linked!" picture; plain text when the picture can't be made, so a link is always confirmed. */
async function linkedMessage(loc: Loc, discordUserId: string, name: string) {
  const c = copy(loc);
  try {
    const [person] = await people([{ id: `discord:${discordUserId}`, name }]);
    return { scene: await linkedScene({ person: person!, site: SITE_NAME }, loc), rows: linkedRows(c) };
  } catch (err) {
    recordError("link confirm picture", err);
    return { scene: null, blocks: [`${emo.txt("correct")} ${c.link.linked(md(name))}`], rows: linkedRows(c) };
  }
}

/** Called by the site once a link is made: confirm it in Discord too. No code (OAuth): a DM. */
export async function announceLinked(rawCode: string | null, discordUserId: string, name: string, siteLocale: Loc | null) {
  const code = rawCode === null ? null : normalizeCode(rawCode);
  const pending = code === null ? undefined : pendingLinks.get(code);
  if (code !== null) pendingLinks.delete(code);
  const loc = siteLocale ?? pending?.loc ?? "nl";
  const message = await linkedMessage(loc, discordUserId, name);
  if (pending && Date.now() - pending.at < REPLY_EDITABLE_MS && pending.i.user.id === discordUserId) {
    try {
      await pending.i.editReply(sceneEdit(message));
      return;
    } catch (err) {
      recordError("link confirm edit", err);
    }
  }
  // No editable reply (a restart, or it expired): a DM. Fails quietly when DMs are closed.
  try {
    const user = await getClient()?.users.fetch(discordUserId);
    await user?.send(sceneMessage(message));
  } catch {
    /* DMs closed or no shared server */
  }
}

export async function onLink(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (ctx.me.userId) {
    return i.reply(
      sceneMessage(
        {
          scene: null,
          blocks: [`${emo.txt("link")} **${c.link.title}**\n${c.link.already(md(ctx.me.name))}`],
          rows: [row(button(cid("link", "unlink"), c.link.unlinkButton, ButtonStyle.Danger), linkButton(siteUrl("/profile"), c.common.openSite))],
        },
        { ephemeral: true },
      ),
    );
  }
  const { code } = createLinkCode(i.user);
  const pretty = formatCode(code);
  for (const [k, v] of pendingLinks) if (Date.now() - v.at > REPLY_EDITABLE_MS || v.i.user.id === i.user.id) pendingLinks.delete(k);
  await i.reply(
    sceneMessage(
      {
        scene: null,
        blocks: [`${emo.txt("link")} **${c.link.title}**\n${c.link.benefits}\n\n${c.link.body(pretty, Math.round(LINK_CODE_TTL_MS / 60_000))}`],
        rows: [row(linkButton(siteUrl(`/discord/link?code=${code}`), c.link.button))],
      },
      { ephemeral: true },
    ),
  );
  const entry = { i, loc: ctx.loc, at: Date.now() };
  pendingLinks.set(code, entry);
  // Forgotten once the reply can't be edited, even when no other /link comes along to prune it.
  setTimeout(() => {
    if (pendingLinks.get(code) === entry) pendingLinks.delete(code);
  }, REPLY_EDITABLE_MS).unref?.();
}

export async function onUnlink(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!unlinkDiscord(ctx.me.discordId)) return say(i, "link", c.link.notLinked(cmd("link")));
  logEvent("unlink", { guildId: ctx.guildId, userId: ctx.me.discordId });
  return say(i, "correct", c.link.unlinked);
}

// ---------- profile ----------

function profileData(userId: string) {
  const u = db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
  if (!u) return null;
  const stats = db.select().from(schema.userStats).where(eq(schema.userStats.userId, userId)).get();
  const xp = stats?.xp ?? 0;
  const lvl = levelFromXp(xp);
  const badges = db.select({ n: count() }).from(schema.userBadge).where(eq(schema.userBadge.userId, userId)).get()?.n ?? 0;
  const week = db
    .select({ userId: schema.xpEvent.userId, xp: sql<number>`sum(${schema.xpEvent.amount})`.as("wxp") })
    .from(schema.xpEvent)
    .where(gte(schema.xpEvent.createdAt, startOfWeek()))
    .groupBy(schema.xpEvent.userId)
    .orderBy(desc(sql`wxp`))
    .all();
  const idx = week.findIndex((w) => w.userId === userId);
  return {
    user: u,
    data: {
      name: displayName(u),
      level: lvl.level,
      levelTitle: LEVEL_TITLES[levelTitleIndex(lvl.level)]!,
      progress: lvl.progress,
      xp,
      streak: stats?.streak ?? 0,
      badges,
      weekXp: idx >= 0 ? Number(week[idx]!.xp) : 0,
      rank: idx >= 0 ? idx + 1 : null,
    },
  };
}


export async function onProfile(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  const target = i.options.getUser("user") ?? i.user;
  const self = target.id === i.user.id;
  const name = discordName(target);
  const linked = linkedUser(target.id);
  if (!linked && !self) return say(i, "players", c.profile.notLinked(md(name)));
  const p = linked ? profileData(linked.user.id) : null;
  if (linked && !p) return say(i, "wrong", c.common.error);
  if (p && !self && !p.user.showOnLeaderboard) return say(i, "players", c.profile.hidden(md(name)));
  await i.deferReply();
  const [person] = await people([{ id: `discord:${target.id}`, name: p ? p.data.name : name }]);
  const lvl = levelFromXp(0);
  const d = p
    ? p.data
    : { name, level: lvl.level, levelTitle: LEVEL_TITLES[levelTitleIndex(lvl.level)]!, progress: 0, xp: 0, streak: 0, badges: 0, weekXp: 0, rank: null };
  const scene = await profileScene(
    { person: person!, level: d.level, levelName: d.levelTitle, progress: d.progress, weekRank: d.rank, xp: d.xp, streak: d.streak, weekXp: d.weekXp, badges: d.badges },
    ctx.loc,
  );
  return i.editReply(
    sceneEdit({
      scene,
      blocks: p ? [] : [`${emo.txt("link")} ${c.profile.guest(cmd("link"))}`],
      rows: [row(button(cid("lb", "show"), c.profile.board, ButtonStyle.Secondary, { emoji: emo.btn("trophy") }), linkButton(siteUrl("/profile"), c.common.openSite))],
    }),
  );
}

// ---------- leaderboard ----------

/** Linked students who used the bot in this server, ranked by XP this week (leaderboard opt-out respected). */
export function guildLeaderboard(guildId: string) {
  const discordIds = db
    .selectDistinct({ id: schema.discordEvent.discordUserId })
    .from(schema.discordEvent)
    .where(eq(schema.discordEvent.guildId, guildId))
    .all()
    .map((r) => r.id)
    .filter((x): x is string => !!x);
  if (!discordIds.length) return [];
  const links = db.select().from(schema.discordLink).where(inArray(schema.discordLink.discordUserId, discordIds)).all();
  if (!links.length) return [];
  const rows = db
    .select({ userId: schema.user.id, name: schema.user.name, email: schema.user.email, nickname: schema.user.nickname, show: schema.user.showOnLeaderboard, xp: sql<number>`coalesce(sum(${schema.xpEvent.amount}), 0)`.as("wxp") })
    .from(schema.user)
    .leftJoin(schema.xpEvent, and(eq(schema.xpEvent.userId, schema.user.id), gte(schema.xpEvent.createdAt, startOfWeek())))
    .where(inArray(schema.user.id, links.map((l) => l.userId)))
    .groupBy(schema.user.id)
    .orderBy(desc(sql`wxp`))
    .all();
  const byUser = new Map(links.map((l) => [l.userId, l.discordUserId]));
  return rows
    .filter((r) => Number(r.xp) > 0)
    .map((r, k) => ({ rank: k + 1, discordId: byUser.get(r.userId)!, name: displayName(r), xp: Number(r.xp), show: r.show }));
}

export async function onLeaderboard(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx) {
  const { c } = ctx;
  // From the profile's button the board is for that person only; the command posts it in the channel.
  const ephemeral = i.isButton();
  if (!ctx.guildId) return say(i, "wrong", c.common.guildOnly);
  const all = guildLeaderboard(ctx.guildId);
  // Opted-out students are hidden from everyone else, in the picture and in the text.
  const shown = all.filter((r) => r.show || r.discordId === ctx.me.discordId).slice(0, 10);
  if (!shown.length) return i.reply(note("trophy", c.leaderboard.empty, { ephemeral }));
  await i.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  const persons = await people(shown.map((r) => ({ id: `discord:${r.discordId}`, name: clip(r.name, 30) })));
  const monday = startOfWeek();
  const range = `${dayMonth(monday, ctx.loc)} – ${dayMonth(new Date(monday.getTime() + 6 * 86400e3 + 3600e3), ctx.loc)}`;
  const scene = await leaderboardScene({ range, rows: shown.map((r, k) => ({ rank: r.rank, person: persons[k]!, xp: r.xp })) }, ctx.loc);
  const mine = all.find((r) => r.discordId === ctx.me.discordId);
  return i.editReply(
    sceneEdit({
      scene,
      blocks: [mine ? c.leaderboard.you(mine.rank, mine.xp) : "", line(c.leaderboard.note)].filter(Boolean),
      rows: [row(linkButton(siteUrl("/leaderboard"), c.common.openSite))],
    }),
  );
}

// ---------- kennismeting ----------

export async function onKm(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const view = await kmView({ id: ctx.me.userId ?? "discord-guest", role: ctx.me.isAdmin ? "admin" : "user" });
  if (!view.km) return i.editReply({ content: `${emo.txt("target")} ${c.km.none}` });
  const linked = !!ctx.me.userId;
  const readers = view.readers.map((r) => {
    const cells = view.cells.filter((x) => x.readerId === r.readerId);
    const answered = cells.reduce((n, x) => n + x.answered, 0);
    const correct = cells.reduce((n, x) => n + x.correct, 0);
    return { title: r.title, questions: r.questions, score: linked && answered > 0 ? Math.round((100 * correct) / answered) : null };
  });
  const scene = await kmScene(
    { name: view.km.name, date: dayMonth(new Date(view.km.date), ctx.loc, true), daysLeft: view.km.daysTo >= 0 ? view.km.daysTo : null, readers },
    ctx.loc,
  );
  const blocks: string[] = [];
  if (linked) {
    const weak = view.weak.cells.slice(0, 6);
    blocks.push(`**${c.km.weak}**\n${weak.length ? weak.map((w) => `• ${md(w.label)}`).join("\n") : c.km.noWeak}`);
  } else blocks.push(`${emo.txt("link")} ${c.km.guest(cmd("link"))}`);
  return i.editReply(
    sceneEdit({
      scene,
      blocks,
      rows: [row(button(cid("quiz", "start"), c.lesson.quiz, ButtonStyle.Primary, { emoji: emo.btn("brain") }), linkButton(siteUrl("/km"), c.km.practise))],
    }),
  );
}

// ---------- lesson ----------

export async function onLesson(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  const id = i.options.getString("lesson", true);
  const scoped = scopedLesson(ctx.guildId, id);
  if (!scoped) return say(i, "lesson", c.common.lessonNotFound);
  await i.deferReply();
  const lesson = db.select().from(schema.lesson).where(eq(schema.lesson.id, id)).get()!;
  const terms = db.select({ n: count() }).from(schema.term).where(eq(schema.term.lessonId, id)).get()?.n ?? 0;
  const audio = db.select({ chapters: schema.lessonAudio.chapters }).from(schema.lessonAudio).where(eq(schema.lessonAudio.lessonId, id)).get();
  const hasAudio = !!audio?.chapters.length;
  const scene = await lessonScene({ code: lesson.code, title: lesson.title, reader: scoped.readerTitle, week: scoped.week, terms, audio: hasAudio }, ctx.loc);
  const points = (lesson.keyPoints ?? []).slice(0, 8);
  const buttons = [
    button(cid("quiz", "start", id), c.lesson.quiz, ButtonStyle.Primary, { emoji: emo.btn("brain") }),
    button(cid("cards", "start", id), c.lesson.cards, ButtonStyle.Secondary, { emoji: emo.btn("flip") }),
  ];
  if (ctx.guildId && hasAudio) buttons.push(button(cid("listen", "start", `l:${id}`), c.lesson.listen, ButtonStyle.Secondary, { emoji: emo.btn("play") }));
  buttons.push(linkButton(siteUrl(`/lesson/${id}`), c.common.openSite));
  return i.editReply(
    sceneEdit({
      scene,
      blocks: points.length ? [`**${c.lesson.keyPoints}**\n${points.map((p) => `• ${md(clip(p, 240))}`).join("\n")}`] : [],
      rows: [row(...buttons)],
    }),
  );
}

// ---------- help & play ----------

/** The same banner every time: rendered once per language. */
const banners = new Map<Loc, Promise<Scene>>();
function helpBanner(loc: Loc) {
  let b = banners.get(loc);
  if (!b) {
    b = bannerScene({ width: 1200, height: 424 }, loc);
    banners.set(loc, b);
    b.catch(() => banners.delete(loc));
  }
  return b;
}

export async function onHelp(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const scene = await helpBanner(ctx.loc);
  const sections = c.help.groups.map((title, g) => {
    const lines = c.help.commands.filter(([group]) => group === g).map(([, name, icon, what]) => `${emo.txt(icon)} ${cmd(name)} · ${what}`);
    return `**${title}**\n${lines.join("\n")}`;
  });
  return i.editReply(
    sceneEdit({
      scene,
      blocks: [line(c.help.intro), sections.join("\n\n")],
      rows: [row(button(cid("link", "start"), c.link.title, ButtonStyle.Primary, { emoji: emo.btn("join") }), linkButton(siteUrl("/"), c.common.openSite))],
    }),
  );
}

export async function onPlay(i: ChatInputCommandInteraction, ctx: Ctx) {
  try {
    await i.launchActivity();
    logEvent("activity_open", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { from: "command" } });
  } catch {
    return say(i, "wrong", ctx.c.play.failed);
  }
}
