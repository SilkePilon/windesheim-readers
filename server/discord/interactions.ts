// Routes every interaction to its feature. Errors are contained (logged for the admin page)
// and answered with a friendly message; nothing a handler throws reaches the website process.
import type { AutocompleteInteraction, ButtonInteraction, ChatInputCommandInteraction, Interaction, ModalSubmitInteraction, StringSelectMenuInteraction } from "discord.js";
import { RateLimiter } from "../lib/rate-limit";
import { env } from "../env";
import { ctxOf, type Ctx } from "./context";
import { lessonsInScope, readersInScope } from "./guilds";
import { copy, locOf } from "./i18n";
import { identify } from "./identity";
import { logEvent, recordError } from "./events";
import { COLOR, card, clip, parseCid, text, v2 } from "./ui";
import { onQuizButton, onQuizModal, startQuiz } from "./handlers/quiz";
import { onCardsButton, startCards } from "./handlers/flashcards";
import { onMistakeCards, onReviewButton } from "./handlers/review";
import { onBattleButton, onBattleCommand, onBattleModal } from "./handlers/battle";
import { listenFromButton, listenOptions, onListenButton, onListenCommand, onListenJump } from "./handlers/listen";
import { onDailyButton, onDailyCommand, onDailyModal } from "./handlers/daily";
import { onHelp, onKm, onLeaderboard, onLesson, onLink, onPlay, onProfile, onUnlink } from "./handlers/misc";

// Per Discord user: commands and button presses (answers included).
const limiter = new RateLimiter([
  { limit: 40, windowMs: 60_000 },
  { limit: 400, windowMs: 3600_000 },
]);

async function autocomplete(i: AutocompleteInteraction) {
  const focused = i.options.getFocused(true);
  const guildId = i.inGuild() ? i.guildId : null;
  const search = String(focused.value ?? "");
  let choices: { name: string; value: string }[] = [];
  if (focused.name === "lesson") {
    choices = lessonsInScope(guildId, { search, limit: 25 }).map((l) => ({ name: clip(`${l.code} · ${l.title} (${l.readerTitle})`, 100), value: l.id }));
  } else if (focused.name === "reader") {
    const q = search.toLowerCase();
    choices = readersInScope(guildId)
      .filter((r) => !q || r.title.toLowerCase().includes(q))
      .slice(0, 25)
      .map((r) => ({ name: clip(r.title, 100), value: r.id }));
  } else if (focused.name === "source") {
    const me = identify(i.user);
    choices = listenOptions(guildId, copy(me.locale ?? locOf(i.locale)), search);
  }
  await i.respond(choices.slice(0, 25));
}

async function command(i: ChatInputCommandInteraction, ctx: Ctx) {
  logEvent("command", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { name: i.commandName } });
  switch (i.commandName) {
    case "link":
      return onLink(i, ctx);
    case "unlink":
      return onUnlink(i, ctx);
    case "quiz":
      return startQuiz(i, ctx, i.options.getString("lesson"));
    case "flashcards":
      return startCards(i, ctx, i.options.getString("lesson"));
    case "lesson":
      return onLesson(i, ctx);
    case "profile":
      return onProfile(i, ctx);
    case "kennismeting":
      return onKm(i, ctx);
    case "help":
      return onHelp(i, ctx);
    case "battle":
      return onBattleCommand(i, ctx);
    case "listen":
      return onListenCommand(i, ctx);
    case "play":
      return onPlay(i, ctx);
    case "leaderboard":
      return onLeaderboard(i, ctx);
    case "daily":
      return onDailyCommand(i, ctx);
  }
}

async function buttonPress(i: ButtonInteraction, ctx: Ctx) {
  const parts = parseCid(i.customId);
  if (!parts) return;
  const [feature, ...args] = parts;
  switch (feature) {
    case "quiz":
      return onQuizButton(i, ctx, args);
    case "cards":
      return onCardsButton(i, ctx, args);
    case "review":
      return onReviewButton(i, ctx, args);
    case "mcards":
      return onMistakeCards(i, ctx, args);
    case "battle":
      return onBattleButton(i, ctx, args);
    case "listen":
      // A source key contains colons: "l:<lessonId>" / "e:<readerId>:<week>".
      if (args[0] === "start") return listenFromButton(i, ctx, args.slice(1).join(":"));
      return onListenButton(i, ctx, args);
    case "daily":
      return onDailyButton(i, ctx, args);
    case "link":
      return args[0] === "unlink" ? onUnlink(i, ctx) : onLink(i, ctx);
  }
}

async function modalSubmit(i: ModalSubmitInteraction, ctx: Ctx) {
  const parts = parseCid(i.customId);
  if (!parts) return;
  const [feature, ...args] = parts;
  if (feature === "quiz") return onQuizModal(i, ctx, args);
  if (feature === "battle") return onBattleModal(i, ctx, args);
  if (feature === "daily") return onDailyModal(i, ctx, args);
}

async function selectMenu(i: StringSelectMenuInteraction, ctx: Ctx) {
  const parts = parseCid(i.customId);
  if (!parts) return;
  const [feature, ...args] = parts;
  if (feature === "listen" && args[0] === "jump") return onListenJump(i, ctx, args);
}

export async function handleInteraction(i: Interaction) {
  try {
    if (i.isAutocomplete()) return await autocomplete(i);
    if (!i.isChatInputCommand() && !i.isButton() && !i.isModalSubmit() && !i.isStringSelectMenu()) return;
    const ctx = ctxOf(i);
    if (!env.rateLimitDisabled) {
      const hit = limiter.hit(i.user.id);
      if (!hit.ok) {
        return await i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(ctx.c.common.rateLimited(Math.ceil(hit.retryAfterMs / 1000))))], { ephemeral: true }));
      }
    }
    if (i.isChatInputCommand()) return await command(i, ctx);
    if (i.isButton()) return await buttonPress(i, ctx);
    if (i.isModalSubmit()) return await modalSubmit(i, ctx);
    if (i.isStringSelectMenu()) return await selectMenu(i, ctx);
  } catch (err) {
    const name = i.isChatInputCommand() ? `/${i.commandName}` : "customId" in i ? String((i as { customId: string }).customId).split(":").slice(0, 3).join(":") : i.type;
    recordError(`interaction ${name}`, err);
    if (!i.isRepliable()) return;
    const body = v2([card(COLOR.pink).addTextDisplayComponents(text(copy(locOf(i.locale)).common.error))], { ephemeral: true });
    try {
      if (i.deferred || i.replied) await i.followUp(body);
      else await i.reply(body);
    } catch {
      /* the interaction expired */
    }
  }
}
