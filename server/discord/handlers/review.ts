// "Bekijk je fouten": the mistakes of a battle or a quiz as ephemeral text, and a Leitner
// mini-round of flashcards over exactly those questions. Kept in memory; nothing is saved
// to the site and no XP is awarded.
import type { ButtonInteraction } from "discord.js";
import { SessionStore, type Ctx } from "../context";
import { emo } from "../emoji";
import { guestId } from "../identity";
import { answerLabel, battleReviews, MistakeDeck, reviewBlocks, reviews, type Mistake } from "../review";
import { cardScene } from "../scenes";
import { ButtonStyle, button, cid, cmd, note, quoteBlock, row, sceneEdit, sceneMessage, type SceneMessage } from "../ui";
import { deliver } from "./deliver";

interface DeckSession {
  createdAt: number;
  ownerDiscordId: string;
  title: string;
  deck: MistakeDeck;
  flipped: boolean;
}

const decks = new SessionStore<DeckSession>(45 * 60_000);

/** cid("review", "b", battleCode) and cid("review", "q", reviewId). */
export async function onReviewButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [kind, id] = args;
  const { c } = ctx;
  let title: string;
  let items: Mistake[];
  if (kind === "b") {
    let r = id ? battleReviews.get(id, ctx.me.participant.id) : null;
    // Someone who linked their account during or after the battle played it as a guest.
    const guest = guestId(ctx.me.discordId);
    if (r && !r.played && ctx.me.participant.id !== guest) r = battleReviews.get(id!, guest) ?? r;
    if (!r) return i.reply(note("timer", c.review.expired(cmd("quiz")), { ephemeral: true }));
    if (!r.played) return i.reply(note("players", c.review.notPlayed, { ephemeral: true }));
    ({ title, items } = r);
  } else {
    const r = id ? reviews.get(id) : null;
    if (!r) return i.reply(note("timer", c.review.expired(cmd("quiz")), { ephemeral: true }));
    if (r.ownerDiscordId !== ctx.me.discordId) return i.reply(note("wrong", c.common.notYours, { ephemeral: true }));
    ({ title, items } = r);
  }
  if (!items.length) return i.reply(note("sparkles", c.review.allGood, { ephemeral: true }));
  const blocks = reviewBlocks(title, items, {
    heading: c.review.heading,
    you: c.review.you,
    right: c.review.right,
    noAnswer: c.review.noAnswer,
    shape: (s) => (s ? emo.shapeTxt(s) : ""),
    true: c.common.true,
    false: c.common.false,
  });
  // The deck gets its own entry, so a battle review can be practised after its board is gone.
  const deckId = reviews.create({ ownerDiscordId: ctx.me.discordId, title, items, createdAt: Date.now() });
  return i.reply(
    sceneMessage(
      { scene: null, blocks, rows: [row(button(cid("mcards", "start", deckId), c.review.practise, ButtonStyle.Primary, { emoji: emo.btn("flip") }))] },
      { ephemeral: true },
    ),
  );
}

async function cardMessage(did: string, s: DeckSession, ctx: Ctx): Promise<SceneMessage> {
  const { c, loc } = ctx;
  const m = s.deck.current()!;
  const chips = [c.review.chip, c.review.pass(s.deck.pass)];
  if (!s.flipped) {
    const scene = await cardScene({ side: "front", chips, front: m.prompt }, loc);
    return { scene, rows: [row(button(cid("mcards", "flip", did), c.cards.show, ButtonStyle.Primary, { emoji: emo.btn("flip") }))] };
  }
  const scene = await cardScene({ side: "back", chips, front: m.prompt, back: answerLabel(m.right, c.common) }, loc);
  return {
    scene,
    blocks: m.explanation ? [quoteBlock(m.explanation)] : [],
    rows: [row(button(cid("mcards", "notyet", did), c.cards.notYet, ButtonStyle.Secondary), button(cid("mcards", "know", did), c.cards.know, ButtonStyle.Success))],
  };
}

/** The buttons of a mistake round: start (from a review), flip, notyet, know. */
export async function onMistakeCards(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, id] = args;
  const { c } = ctx;
  if (action === "start") {
    const r = id ? reviews.get(id) : null;
    if (!r) return i.reply(note("timer", c.review.expired(cmd("quiz")), { ephemeral: true }));
    if (r.ownerDiscordId !== ctx.me.discordId) return i.reply(note("wrong", c.common.notYours, { ephemeral: true }));
    const s: DeckSession = { createdAt: Date.now(), ownerDiscordId: r.ownerDiscordId, title: r.title, deck: new MistakeDeck(r.items), flipped: false };
    const did = decks.create(s);
    return deliver(i, "reply", () => cardMessage(did, s, ctx));
  }
  const s = id ? decks.get(id) : null;
  if (!s) return i.reply(note("timer", c.review.expired(cmd("quiz")), { ephemeral: true }));
  if (s.ownerDiscordId !== ctx.me.discordId) return i.reply(note("wrong", c.common.notYours, { ephemeral: true }));
  if (action === "flip") {
    if (s.deck.done) return i.deferUpdate();
    s.flipped = true;
    return deliver(i, "update", () => cardMessage(id!, s, ctx));
  }
  if ((action === "know" || action === "notyet") && s.flipped) {
    s.flipped = false;
    if (action === "know") s.deck.know();
    else s.deck.notYet();
    if (s.deck.done) {
      decks.delete(id!);
      return i.update(sceneEdit({ scene: null, blocks: [`${emo.txt("sparkles")} ${c.review.done(s.deck.known, s.deck.total)}`] }));
    }
    return deliver(i, "update", () => cardMessage(id!, s, ctx));
  }
  return i.deferUpdate();
}
