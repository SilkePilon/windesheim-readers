// The smaller commands: /link, /unlink, /profile, /leaderboard, /kennismeting, /lesson, /help, /play.
import { AttachmentBuilder, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";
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
import { logEvent } from "../events";
import { ProfileCard, renderCard } from "../cards";
import { ButtonStyle, COLOR, LOGO_URL, button, card, cid, clip, gallery, linkButton, md, relTime, row, sep, siteUrl, text, thumbSection, v2, v2edit } from "../ui";
import { recordError } from "../events";

const say = (i: ChatInputCommandInteraction | ButtonInteraction, msg: string, color: number = COLOR.muted) =>
  i.reply(v2([card(color).addTextDisplayComponents(text(msg))], { ephemeral: true }));

// ---------- linking ----------

/**
 * The /link reply waiting for its code to be confirmed on the site, so the bot can turn that
 * same (ephemeral) message into "linked!" the moment it happens. Interaction tokens last 15
 * minutes and a code 10, so the reply is always still editable; after a restart we DM instead.
 */
const pendingLinks = new Map<string, { i: ChatInputCommandInteraction | ButtonInteraction; loc: Loc; at: number }>();
const REPLY_EDITABLE_MS = 14 * 60_000;

function linkedView(loc: Loc, name: string) {
  const c = copy(loc);
  return [
    card(COLOR.mint)
      .addTextDisplayComponents(text(`## ✅ ${c.link.doneTitle}\n${c.link.done(md(name))}`))
      .addActionRowComponents(
        row(
          button(cid("quiz", "start"), c.link.quiz, ButtonStyle.Primary, { emoji: "🎯" }),
          button(cid("cards", "start", "-"), c.link.cards, ButtonStyle.Secondary, { emoji: "🃏" }),
          linkButton(siteUrl("/profile"), c.link.profile),
        ),
      ),
  ];
}

/** Called by the site once a link is made: confirm it in Discord too. No code (OAuth): a DM. */
export async function announceLinked(rawCode: string | null, discordUserId: string, name: string, siteLocale: Loc | null) {
  const code = rawCode === null ? null : normalizeCode(rawCode);
  const pending = code === null ? undefined : pendingLinks.get(code);
  if (code !== null) pendingLinks.delete(code);
  const loc = siteLocale ?? pending?.loc ?? "nl";
  if (pending && Date.now() - pending.at < REPLY_EDITABLE_MS && pending.i.user.id === discordUserId) {
    try {
      await pending.i.editReply(v2edit(linkedView(loc, name)));
      return;
    } catch (err) {
      recordError("link confirm edit", err);
    }
  }
  // No editable reply (a restart, or it expired): a DM. Fails quietly when DMs are closed.
  try {
    const user = await getClient()?.users.fetch(discordUserId);
    await user?.send(v2(linkedView(loc, name)));
  } catch {
    /* DMs closed or no shared server */
  }
}

export async function onLink(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (ctx.me.userId) {
    const box = card(COLOR.mint)
      .addTextDisplayComponents(text(`## 🔗 ${c.link.title}\n${c.link.already(md(ctx.me.name))}`))
      .addActionRowComponents(row(button(cid("link", "unlink"), c.link.unlinkButton, ButtonStyle.Danger), linkButton(siteUrl("/profile"), c.common.openSite)));
    return i.reply(v2([box], { ephemeral: true }));
  }
  const { code } = createLinkCode(i.user);
  const pretty = formatCode(code);
  for (const [k, v] of pendingLinks) if (Date.now() - v.at > REPLY_EDITABLE_MS || v.i.user.id === i.user.id) pendingLinks.delete(k);
  const box = card(COLOR.primary)
    .addSectionComponents(thumbSection(`## 🔗 ${c.link.title}\n${c.link.benefits}`, LOGO_URL()))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(c.link.body(pretty, Math.round(LINK_CODE_TTL_MS / 60_000))))
    .addActionRowComponents(row(linkButton(siteUrl(`/discord/link?code=${code}`), c.link.button, "🔗")));
  await i.reply(v2([box], { ephemeral: true }));
  pendingLinks.set(code, { i, loc: ctx.loc, at: Date.now() });
}

export async function onUnlink(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!unlinkDiscord(ctx.me.discordId)) return say(i, c.link.notLinked);
  logEvent("unlink", { guildId: ctx.guildId, userId: ctx.me.discordId });
  return say(i, `✅ ${c.link.unlinked}`, COLOR.mint);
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
  const linked = linkedUser(target.id);
  if (!linked) return say(i, self ? c.link.notLinked : c.profile.notLinked(md(target.globalName ?? target.username)));
  const p = profileData(linked.user.id);
  if (!p) return say(i, c.common.error);
  if (!self && !p.user.showOnLeaderboard) return say(i, c.profile.hidden(md(target.globalName ?? target.username)));
  await i.deferReply();
  const png = await renderCard(
    ProfileCard({
      d: p.data,
      labels: { level: c.profile.level(p.data.level), xp: c.profile.xp, streak: c.profile.streak, badges: c.profile.badges, week: c.profile.week, rank: c.profile.rank },
    }),
  );
  const file = new AttachmentBuilder(png, { name: "profile.png" });
  const box = card(COLOR.primary).addMediaGalleryComponents(gallery("attachment://profile.png")).addActionRowComponents(row(linkButton(siteUrl("/profile"), c.common.openSite)));
  return i.editReply({ components: [box], files: [file], flags: v2([]).flags, allowedMentions: { parse: [] } });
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

export async function onLeaderboard(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return say(i, c.common.guildOnly);
  const all = guildLeaderboard(ctx.guildId);
  const shown = all.filter((r) => r.show || r.discordId === ctx.me.discordId).slice(0, 15);
  const medal = (n: number) => ["🥇", "🥈", "🥉"][n - 1] ?? `**${n}.**`;
  const box = card(COLOR.gold).addTextDisplayComponents(text(`## 🏆 ${c.leaderboard.title}`));
  if (!shown.length) box.addTextDisplayComponents(text(c.leaderboard.empty));
  else box.addTextDisplayComponents(text(shown.map((r) => `${medal(r.rank)} ${md(clip(r.name, 30))} · **${r.xp} XP**`).join("\n")));
  const mine = all.find((r) => r.discordId === ctx.me.discordId);
  if (mine) box.addSeparatorComponents(sep()).addTextDisplayComponents(text(c.leaderboard.you(mine.rank, mine.xp)));
  box.addTextDisplayComponents(text(`-# ${c.leaderboard.note}`));
  box.addActionRowComponents(row(linkButton(siteUrl("/leaderboard"), c.common.openSite)));
  return i.reply(v2([box]));
}

// ---------- kennismeting ----------

export async function onKm(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  const view = await kmView({ id: ctx.me.userId ?? "discord-guest", role: ctx.me.isAdmin ? "admin" : "user" });
  if (!view.km) return say(i, c.km.none);
  const when = relTime(view.km.date);
  const box = card(COLOR.orange)
    .addTextDisplayComponents(text(`## 📝 ${c.km.title}\n${c.km.next(md(view.km.name), when)}`))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`**${c.km.readers}**\n${view.readers.map((r) => `• ${md(r.title)} · ${c.km.questions(r.questions)}`).join("\n")}`));
  if (ctx.me.userId) {
    const weak = view.weak.cells.slice(0, 6);
    box.addSeparatorComponents(sep());
    box.addTextDisplayComponents(text(`**${c.km.weak}**\n${weak.length ? weak.map((w) => `• ${md(w.label)}`).join("\n") : c.km.noWeak}`));
  } else box.addTextDisplayComponents(text(`-# ${c.common.linkHint}`));
  box.addActionRowComponents(row(button(cid("quiz", "start"), c.lesson.quiz, ButtonStyle.Primary, { emoji: "🎯" }), linkButton(siteUrl("/km"), c.km.practise)));
  return i.reply(v2([box], { ephemeral: true }));
}

// ---------- lesson ----------

export async function onLesson(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  const id = i.options.getString("lesson", true);
  const scoped = scopedLesson(ctx.guildId, id);
  if (!scoped) return say(i, c.common.lessonNotFound);
  const lesson = db.select().from(schema.lesson).where(eq(schema.lesson.id, id)).get()!;
  const terms = db.select({ n: count() }).from(schema.term).where(eq(schema.term.lessonId, id)).get()?.n ?? 0;
  const audio = db.select({ chapters: schema.lessonAudio.chapters }).from(schema.lessonAudio).where(eq(schema.lessonAudio.lessonId, id)).get();
  const points = (lesson.keyPoints ?? []).slice(0, 8);
  const box = card(COLOR.primary)
    .addTextDisplayComponents(text(`-# ${md(scoped.readerTitle)} · ${c.common.week(scoped.week)}\n## ${md(lesson.code)} · ${md(lesson.title)}`))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`**${c.lesson.keyPoints}**\n${points.map((p) => `• ${md(p)}`).join("\n") || "—"}`))
    .addTextDisplayComponents(text(`-# ${c.lesson.glossary(terms)}`));
  const buttons = [
    button(cid("quiz", "start", id), c.lesson.quiz, ButtonStyle.Primary, { emoji: "🎯" }),
    button(cid("cards", "start", id), c.lesson.cards, ButtonStyle.Secondary, { emoji: "🃏" }),
  ];
  if (ctx.guildId && audio?.chapters.length) buttons.push(button(cid("listen", "start", `l:${id}`), c.lesson.listen, ButtonStyle.Secondary, { emoji: "🎧" }));
  buttons.push(linkButton(siteUrl(`/lesson/${id}`), c.common.openSite));
  box.addActionRowComponents(row(...buttons));
  return i.reply(v2([box]));
}

// ---------- help & play ----------

export async function onHelp(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  const box = card(COLOR.primary)
    .addSectionComponents(thumbSection(`## ${c.help.title}\n${c.help.intro}`, LOGO_URL()))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(c.help.lines.join("\n")))
    .addActionRowComponents(row(button(cid("link", "start"), "/link", ButtonStyle.Primary, { emoji: "🔗" }), linkButton(siteUrl("/"), c.common.openSite)));
  return i.reply(v2([box], { ephemeral: true }));
}

export async function onPlay(i: ChatInputCommandInteraction, ctx: Ctx) {
  try {
    await i.launchActivity();
    logEvent("activity_open", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { from: "command" } });
  } catch {
    return say(i, ctx.c.play.failed, COLOR.pink);
  }
}

