// /flashcards: an ephemeral review session. Linked students review their FSRS queue (due
// cards first, then new cards of the chosen lesson) with Again/Hard/Good/Easy and earn card
// XP, exactly like the site. Guests flip random cards of the lesson or server.
import type { ButtonInteraction, ChatInputCommandInteraction } from "discord.js";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import { createEmptyCard, type Grade } from "ts-fsrs";
import { db, schema } from "../../db";
import { shuffle } from "../../lib/answers";
import { fromCard, previewIntervals, scheduler, toCard } from "../../lib/fsrs";
import { award } from "../../routes/learn";
import { XP } from "../../../shared/game";
import { SessionStore, type Ctx } from "../context";
import { lessonsInScope, scopedLesson } from "../guilds";
import type { Copy, Loc } from "../i18n";
import { logEvent } from "../events";
import { ButtonStyle, COLOR, bar, button, card, cid, linkButton, md, row, sep, siteUrl, text, v2, v2edit } from "../ui";

const SESSION_SIZE = 10;

interface CardItem {
  id: string;
  lessonId: string;
  lessonCode: string;
  front: string;
  back: string;
  isNew: boolean;
}

interface CardSession {
  createdAt: number;
  discordId: string;
  lessonId: string | null;
  cards: CardItem[];
  index: number;
  flipped: boolean;
  reviewed: number;
  xp: number;
}

const sessions = new SessionStore<CardSession>(45 * 60_000);

function cardsForGuest(lessonIds: string[]): CardItem[] {
  if (!lessonIds.length) return [];
  const rows = db
    .select({ id: schema.flashcard.id, lessonId: schema.flashcard.lessonId, lessonCode: schema.lesson.code, front: schema.flashcard.front, back: schema.flashcard.back })
    .from(schema.flashcard)
    .innerJoin(schema.lesson, eq(schema.lesson.id, schema.flashcard.lessonId))
    .where(inArray(schema.flashcard.lessonId, lessonIds))
    .all();
  return shuffle(rows)
    .slice(0, SESSION_SIZE)
    .map((r) => ({ ...r, isNew: false }));
}

function cardsForUser(userId: string, lessonIds: string[], lessonId: string | null): CardItem[] {
  if (!lessonIds.length) return [];
  const scope = lessonId ? eq(schema.flashcard.lessonId, lessonId) : inArray(schema.flashcard.lessonId, lessonIds);
  const due = db
    .select({ id: schema.flashcard.id, lessonId: schema.flashcard.lessonId, lessonCode: schema.lesson.code, front: schema.flashcard.front, back: schema.flashcard.back })
    .from(schema.cardReview)
    .innerJoin(schema.flashcard, eq(schema.flashcard.id, schema.cardReview.flashcardId))
    .innerJoin(schema.lesson, eq(schema.lesson.id, schema.flashcard.lessonId))
    .where(and(eq(schema.cardReview.userId, userId), lte(schema.cardReview.due, new Date()), scope))
    .orderBy(asc(schema.cardReview.due))
    .limit(SESSION_SIZE)
    .all()
    .map((r) => ({ ...r, isNew: false }));
  if (due.length >= SESSION_SIZE || !lessonId) return due;
  const fresh = db
    .select({ id: schema.flashcard.id, lessonId: schema.flashcard.lessonId, lessonCode: schema.lesson.code, front: schema.flashcard.front, back: schema.flashcard.back })
    .from(schema.flashcard)
    .innerJoin(schema.lesson, eq(schema.lesson.id, schema.flashcard.lessonId))
    .leftJoin(schema.cardReview, and(eq(schema.cardReview.flashcardId, schema.flashcard.id), eq(schema.cardReview.userId, userId)))
    .where(and(scope, isNull(schema.cardReview.userId)))
    .limit(SESSION_SIZE)
    .all();
  return [...due, ...shuffle(fresh).map((r) => ({ ...r, isNew: true }))].slice(0, SESSION_SIZE);
}

/** "10 min", "3 d", … */
export function shortInterval(ms: number, loc: Loc) {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${Math.max(1, min)} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ${loc === "nl" ? "u" : "h"}`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} ${loc === "nl" ? "d" : "d"}`;
  const mo = Math.round(d / 30);
  return `${mo} ${loc === "nl" ? "mnd" : "mo"}`;
}

function intervals(userId: string, cardId: string) {
  const now = new Date();
  const r = db
    .select()
    .from(schema.cardReview)
    .where(and(eq(schema.cardReview.userId, userId), eq(schema.cardReview.flashcardId, cardId)))
    .get();
  return previewIntervals(r ? toCard(r) : createEmptyCard(now), now);
}

function view(sid: string, s: CardSession, ctx: Ctx) {
  const { c, loc } = ctx;
  const item = s.cards[s.index]!;
  const head = `-# ${c.cards.title} · ${md(item.lessonCode)} · ${c.cards.progress(s.index + 1, s.cards.length)}${item.isNew ? ` · ✨ ${c.cards.isNew}` : ""}`;
  const box = card(s.flipped ? COLOR.blue : COLOR.primary)
    .addTextDisplayComponents(text(head))
    .addTextDisplayComponents(text(`## ${md(item.front)}`));
  if (!s.flipped) {
    box.addTextDisplayComponents(text(`-# ${bar(s.index, s.cards.length, 12)}`));
    box.addActionRowComponents(row(button(cid("cards", "flip", sid), c.cards.show, ButtonStyle.Primary, { emoji: "🔄" })));
    return [box];
  }
  box.addSeparatorComponents(sep()).addTextDisplayComponents(text(md(item.back)));
  if (ctx.me.userId) {
    const iv = intervals(ctx.me.userId, item.id);
    box.addActionRowComponents(
      row(
        button(cid("cards", "rate", sid, 1), `${c.cards.again} · ${shortInterval(iv.again, loc)}`, ButtonStyle.Danger),
        button(cid("cards", "rate", sid, 2), `${c.cards.hard} · ${shortInterval(iv.hard, loc)}`, ButtonStyle.Secondary),
        button(cid("cards", "rate", sid, 3), `${c.cards.good} · ${shortInterval(iv.good, loc)}`, ButtonStyle.Success),
        button(cid("cards", "rate", sid, 4), `${c.cards.easy} · ${shortInterval(iv.easy, loc)}`, ButtonStyle.Primary),
      ),
    );
  } else {
    box.addActionRowComponents(
      row(button(cid("cards", "rate", sid, 1), c.cards.notYet, ButtonStyle.Secondary, { emoji: "🔁" }), button(cid("cards", "rate", sid, 3), c.cards.know, ButtonStyle.Success, { emoji: "✅" })),
    );
  }
  return [box];
}

function doneView(s: CardSession, ctx: Ctx) {
  const { c } = ctx;
  const box = card(COLOR.gold)
    .addTextDisplayComponents(text(`## 🎉 ${c.cards.done}`))
    .addTextDisplayComponents(text(c.cards.reviewed(s.reviewed) + (s.xp > 0 ? `\n**${c.common.xp(s.xp)}**` : "")));
  if (!ctx.me.userId) box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`-# ${c.common.linkHint}`));
  box.addActionRowComponents(row(button(cid("cards", "start", s.lessonId ?? "-"), c.cards.more, ButtonStyle.Primary, { emoji: "🔁" }), linkButton(siteUrl("/review"), c.common.openSite)));
  return [box];
}

const emptyBox = (c: Copy, msg: string) => [card(COLOR.muted).addTextDisplayComponents(text(msg))];

export async function startCards(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx, lessonId: string | null) {
  const { c } = ctx;
  if (lessonId && !scopedLesson(ctx.guildId, lessonId)) return i.reply(v2(emptyBox(c, c.common.lessonNotFound), { ephemeral: true }));
  const lessonIds = lessonsInScope(ctx.guildId).map((l) => l.id);
  if (!lessonIds.length) return i.reply(v2(emptyBox(c, c.common.noContent), { ephemeral: true }));
  const cards = ctx.me.userId ? cardsForUser(ctx.me.userId, lessonIds, lessonId) : cardsForGuest(lessonId ? [lessonId] : lessonIds);
  if (!cards.length) return i.reply(v2(emptyBox(c, lessonId ? c.cards.noneLesson : c.cards.none), { ephemeral: true }));
  const s: CardSession = { createdAt: Date.now(), discordId: ctx.me.discordId, lessonId, cards, index: 0, flipped: false, reviewed: 0, xp: 0 };
  const sid = sessions.create(s);
  logEvent("flashcards", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { lessonId, cards: cards.length, linked: !!ctx.me.userId } });
  return i.reply(v2(view(sid, s, ctx), { ephemeral: true }));
}

export async function onCardsButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, a, b] = args;
  if (action === "start") return startCards(i, ctx, a && a !== "-" ? a : null);
  const s = sessions.get(a!);
  if (!s) return i.reply(v2(emptyBox(ctx.c, ctx.c.common.expired), { ephemeral: true }));
  if (s.discordId !== ctx.me.discordId) return i.reply(v2(emptyBox(ctx.c, ctx.c.common.notYours), { ephemeral: true }));
  if (action === "flip") {
    s.flipped = true;
    return i.update(v2edit(view(a!, s, ctx)));
  }
  if (action === "rate" && s.flipped) {
    const rating = Number(b) as 1 | 2 | 3 | 4;
    // Claim this card before any await: a double click must not rate it (and pay XP) twice.
    const item = s.cards[s.index]!;
    const last = s.index + 1 >= s.cards.length;
    s.flipped = false;
    s.reviewed++;
    if (last) sessions.delete(a!);
    else s.index++;
    if (ctx.me.userId && [1, 2, 3, 4].includes(rating)) {
      const uid = ctx.me.userId;
      const now = new Date();
      const existing = db
        .select()
        .from(schema.cardReview)
        .where(and(eq(schema.cardReview.userId, uid), eq(schema.cardReview.flashcardId, item.id)))
        .get();
      const next = scheduler.next(existing ? toCard(existing) : createEmptyCard(now), now, rating as Grade).card;
      db.insert(schema.cardReview)
        .values({ userId: uid, flashcardId: item.id, lessonId: item.lessonId, ...fromCard(next), lastRating: rating })
        .onConflictDoUpdate({ target: [schema.cardReview.userId, schema.cardReview.flashcardId], set: { ...fromCard(next), lastRating: rating } })
        .run();
      const res = await award(uid, XP.card[rating] ?? 1, "card", [{ kind: "card_review" }, { kind: "card_lesson", lessonId: item.lessonId }]);
      s.xp += res.gained;
    }
    return i.update(v2edit(last ? doneView(s, ctx) : view(a!, s, ctx)));
  }
  return i.deferUpdate();
}
