# Discord redesign (v1.5.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every Discord bot message with picture-first scenes in the site's style, our own icon set and native Discord controls, and add mistake review and Linked Roles.

**Architecture:** Satori scenes (`server/discord/scenes/`) render one PNG per state change; handlers send them as a Components V2 media gallery plus one `-#` line and action rows. An application-emoji icon set (`server/discord/emoji/`) replaces Unicode emoji. Mistake review lives in memory (`server/discord/review.ts`). Linked Roles adds an OAuth flow, a `discord_oauth` table and metadata pushes (`server/discord/roles/`).

**Tech Stack:** Bun 1.4.5, Hono, SQLite + Drizzle, discord.js 14.28.1 (Components V2, modals with Label/RadioGroup/CheckboxGroup), satori + @resvg/resvg-js (`server/og/render.ts`), React 19 + Vite + shadcn on the site, i18next (`src/locales/{nl,en}.ts`).

**Spec:** `docs/superpowers/specs/2026-12-12-discord-redesign-design.md` (read it first; mockups in `docs/superpowers/specs/2026-12-12-discord-redesign/`). The mockup source that produced those PNGs (palette, tiles, confetti, avatar, shapes, icon SVGs) is at `/tmp/claude-1000/-home-node--t3-projects-windesheim-readers/d005a548-dff2-44d8-a252-80167fb83487/scratchpad/mock/scratch-mock.tsx`; reuse its drawing code, not its sizes.

## Global Constraints

- Never write "KM" in UI copy: always "kennismeting" (code identifiers may keep `km`).
- All bot copy goes through `server/discord/i18n.ts`, nl and en. Ephemeral messages follow the person's language (`ctx.c`); shared posts follow the server's language (`copy(ctx.guildLoc)`).
- Legibility at 1200 px wide: anything needed to play or understand ≥ **40 px**; secondary labels (chips, stat labels) ≥ **30 px**; smaller only for decoration whose information is also in the text line or on the buttons.
- Every picture has alt text: the media-gallery item description (≤ 1024 chars), built from the same data.
- Components V2 limits per message: ≤ **40** components, ≤ **4000** characters of text; a modal has ≤ **5** top-level Labels/Text Displays; a select has ≤ **25** options; custom ids ≤ 100 chars (`cid()` already enforces this).
- No Containers with accent bars anywhere. Message shape: one media gallery → at most one `-#` line (plus the text blocks the spec names, e.g. an explanation quote) → action rows.
- Buttons: Secondary default; Primary = the main action (Start, Draai om, Pause/Play, Nog een battle); Success = join or a positive toggle; Danger = stop. Player controls are icon-only. Answer labels clipped at ~60 chars.
- Unicode emoji appear only as the `emo` fallback.
- A click is acknowledged within ~1 s; the new picture is visible within ~2 s. Rendering stays in-process (measured: a 1200×660 scene renders in ~22 ms warm, ~140 ms cold).
- Do not change scoring, XP, badges, the shared battle engine's rules or the Activity. Battle answers are **not** written to `question_result`.
- Do not build context-menu commands or scheduled events. Bot permissions stay as they are. No new npm dependencies.
- The Stop button stays on every live battle board (lobby, countdown, question, reveal) for the host or Manage Server; `tests/discord-battle.test.ts` keeps passing.
- Discord battles default to 30 s to answer **after** the question is read aloud (`DISCORD_DEFAULT_SECONDS`, `readingMs` in `server/live/battle.ts`); keep that wiring.
- Done means: `bun test` green (full suite, not one file) and `bunx tsc --noEmit` clean. Report any failure you saw by name.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage files by name (`git add <paths>`), never `git add -A`.

## Review Focus

1. **Long or odd text in pictures** (300-char prompts, 120-char options, 30-char names with emoji or CJK) must shrink or clamp inside its tile, never overflow the picture or crash satori. Owner: Task 1 (`long text` fixtures in the scene test and the visual script).
2. **A slow or failing avatar fetch** (Discord CDN down, deleted user, no avatar) must fall back to the initial circle within 1.5 s; a picture never waits longer. Owner: Task 3 (test with a fetch that never resolves).
3. **An interaction token older than 15 minutes** (long battles, the "Jouw spel" panel, the listening panel) must not crash or spam errors: the panel is recreated by the next click, bot-token edits keep the board alive. Owner: Task 5 (fake clock test of the panel).
4. **Emoji sync failing** (API error, rate limit, name clash) leaves every helper on its Unicode fallback and the bot still starts. Owner: Task 3.
5. **OAuth callback edge cases**: the user cancels (`error=access_denied`), the state cookie is missing or expired (another browser), the user logged out in between, or the Discord account belongs to someone else: each lands on `/discord/connected?status=…` with a friendly message, never a 500. Owner: Task 4.

## Shared contracts

Every task may rely on these names. The owner task creates them; nobody else changes their signatures.

```ts
// server/discord/shapes.ts — Task 0
export type ShapeName = "triangle" | "diamond" | "circle" | "square" | "hexagon" | "star";
export const SHAPE_ORDER: readonly ShapeName[]; // triangle(pink) diamond(blue) circle(gold) square(mint) hexagon(orange) star(lilac)
export function shapesFor(kind: "mc" | "tf", count: number): ShapeName[]; // tf → ["diamond", "triangle"] = [Waar, Niet waar]

// server/discord/scenes/types.ts — Task 0
export interface Person { id: string; name: string; avatar: string | null } // avatar: PNG data URI, null → initial circle
export interface Scene { png: Buffer; name: string; alt: string }
export type SceneTheme = "battle" | "quiz" | "checkpoint" | "daily";

// server/discord/config.ts — Task 0 (persisted in the "discord" setting under `sync`)
export function getSync<T>(key: string): T | undefined;
export function setSync(key: string, value: unknown): void;

// server/discord/scenes/index.ts — Task 1. Every scene: (data, loc) => Promise<Scene>, 1200 px wide.
questionScene(d: { theme: SceneTheme; title?: string; chips: string[]; prompt: string; kind: "choice" | "fill" | "order"; options?: string[]; shapes?: ShapeName[]; items?: string[] }, loc)
revealScene(d: { theme: SceneTheme; title?: string; chips: string[]; prompt: string; options: string[]; shapes: ShapeName[]; correct: number[]; picks?: Person[][]; counts?: number[]; percents?: number[]; mine?: number | null; summary: string }, loc)
answerScene(d: { theme: SceneTheme; chips: string[]; prompt: string; yours: string; right: string; correct: boolean }, loc)
lobbyScene(d: { title: string; chips: string[]; players: Person[]; hostId: string; code: string; site: string; ready: boolean }, loc)
podiumScene(d: { title: string; top: { person: Person; points: number }[]; players: number }, loc)
quizResultScene(d: { lesson: string; score: number; total: number; xp: number | null; dots: boolean[] }, loc)
cardScene(d: { side: "front" | "back"; chips: string[]; front: string; back?: string; isNew?: boolean }, loc)
cardsDoneScene(d: { title: string; reviewed: number; xp: number | null }, loc)
nowPlayingScene(d: { cover: string; title: string; part: number; parts: number; listeners: Person[]; paused: boolean; checkpoint: boolean }, loc)
listenEndScene(d: { cover: string; title: string; parts: number }, loc)
profileScene(d: { person: Person; level: number; levelName: string; progress: number; weekRank: number | null; xp: number; streak: number; weekXp: number; badges: number }, loc)
leaderboardScene(d: { range: string; rows: { rank: number; person: Person; xp: number }[] }, loc)
lessonScene(d: { code: string; title: string; reader: string; week: number | null; terms: number; audio: boolean }, loc)
kmScene(d: { name: string; date: string; daysLeft: number | null; readers: { title: string; questions: number; score: number | null }[] }, loc)
linkedScene(d: { person: Person; site: string }, loc)
bannerScene(size: { width: number; height: number }, loc) // banner design A, also the help picture

// server/discord/emoji/index.ts — Task 3
export type TileName = "correct" | "wrong" | "xp" | "streak" | "timer" | "trophy" | "crown" | "sparkles" | "listen" | "battle" | "cards" | "lesson" | "brain" | "daily" | "players" | "join" | "target" | "again" | "game" | "link";
export type GlyphName = "play" | "pause" | "next" | "prev" | "stop" | "join" | "trophy" | "game" | "settings" | "brain" | "swords" | "chart" | "review" | "flip";
export const emo: {
  txt(name: TileName): string;                          // "<:wr_correct:123…>" or the Unicode fallback
  btn(name: GlyphName): { id?: string; name: string };   // for setEmoji on buttons and select options
  shapeTxt(s: ShapeName): string;
  shapeBtn(s: ShapeName): { id?: string; name: string };
};

// server/discord/avatars.ts — Task 3
export function discordIdOf(playerId: string): string | null;     // "discord:123" → "123"; site user id → linked Discord id; else null
export function avatarDataUri(discordId: string | null): Promise<string | null>;
export function people(list: { id: string; name: string }[]): Promise<Person[]>; // parallel, never slower than ~1.5 s

// server/discord/ui.ts — Task 3 (existing helpers stay: cid, parseCid, md, clip, button, linkButton, row, relTime, siteUrl)
export interface SceneMessage { scene: Scene | null; blocks?: string[]; rows?: ActionRowBuilder<MessageActionRowComponentBuilder>[] }
export function sceneMessage(m: SceneMessage, opts?: { ephemeral?: boolean }): /* reply/send/followUp payload */;
export function sceneEdit(m: SceneMessage): /* edit/update payload; replaces the picture (attachments: [] + files) */;
export function editKeep(edit: (payload: MessageEditOptions) => Promise<Message>, last: Scene, m: Omit<SceneMessage, "scene">): Promise<Message>;
export function note(icon: TileName, text: string, opts?: { ephemeral?: boolean }): /* plain text payload */;
export function cmd(name: string): string;  // "</battle:id>" once command ids are known, else "`/battle`"
export function line(...parts: (string | null | undefined | false)[]): string; // "-# a · b", empty parts dropped

// server/discord/review.ts — Task 2
export interface Mistake { prompt: string; given: string | null; givenShape: ShapeName | null; right: string; rightShape: ShapeName | null; explanation: string | null }
export const battleReviews: {
  reveal(code: string, title: string, question: BattleQuestionView, results: Record<string, { answer: unknown; correct: boolean } | null>, playerIds: string[]): void;
  end(code: string): void;                       // starts the 30-minute lifetime
  get(code: string, participantId: string): { title: string; items: Mistake[]; played: boolean } | null;
};
export const reviews: SessionStore<{ ownerDiscordId: string; title: string; items: Mistake[]; createdAt: number }>; // 30 min
export function quizMistakes(s: QuizSession): Mistake[];
export class MistakeDeck { constructor(items: Mistake[]); current(): Mistake | null; know(): void; notYet(): void; readonly pass: number; readonly known: number; readonly total: number; readonly done: boolean } // done: all known or 3 passes
export function reviewBlocks(title: string, items: Mistake[], f: { heading: (title: string) => string; you: string; right: string; noAnswer: string; shape: (s: ShapeName | null) => string }): string[]; // ≤10 items, explanation ≤280 chars, total ≤3500 chars

// Custom ids shared between tasks
cid("review", "b", battleCode)   // board / panel "Bekijk je fouten" in a battle → Task 6 handles it
cid("review", "q", reviewId)     // quiz result "Bekijk je fouten" → Task 6 handles it
```

`announceLinked(rawCode: string | null, discordUserId: string, name: string, siteLocale: Loc | null)` in `handlers/misc.ts`: Task 4 makes `rawCode` nullable (OAuth links have no code: DM directly); Task 8 restyles its message.

## Execution order

- **Task 0** (prep, on `feat/discord-redesign`).
- **Wave 1, in parallel, one git worktree and branch each:** Task 1 (scenes), Task 2 (review logic), Task 3 (icons, avatars, message builders), Task 4 (Linked Roles).
- Merge wave 1 into `feat/discord-redesign`.
- **Wave 2, in parallel:** Task 5 (battle), Task 6 (quiz, flashcards, review UI), Task 7 (listening, daily), Task 8 (other surfaces, banner).
- Merge, Task 9 (cleanup and release checks), then release v1.5.0.

---

### Task 0: Shared contracts

**Files:**
- Create: `server/discord/shapes.ts`, `server/discord/scenes/types.ts`
- Modify: `server/discord/config.ts` (add `getSync`/`setSync`), `server/discord/i18n.ts` (empty `scenes`, `review`, `roles`, `form` sections in nl and en, each in a different place so parallel tasks don't touch neighbouring lines)
- Test: `tests/discord.test.ts`

**Interfaces:** Produces the first three blocks of Shared contracts.

- [ ] **Step 1: Write the failing tests**

```ts
test("shapes: multiple choice follows the site's order, true/false is Waar=diamond", () => {
  expect(shapesFor("mc", 4)).toEqual(["triangle", "diamond", "circle", "square"]);
  expect(shapesFor("mc", 6)).toEqual(["triangle", "diamond", "circle", "square", "hexagon", "star"]);
  expect(shapesFor("tf", 2)).toEqual(["diamond", "triangle"]);
});
test("config: sync state round-trips and survives a config update", () => {
  setSync("emoji", { a: "1" });
  updateDiscordConfig({ enabled: false });
  expect(getSync<{ a: string }>("emoji")).toEqual({ a: "1" });
});
```

- [ ] **Step 2: Run** `bun test tests/discord.test.ts` → FAIL (missing exports).
- [ ] **Step 3: Implement** the contracts above.
- [ ] **Step 4: Run** `bun test tests/discord.test.ts && bunx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `chore(discord): shared contracts for the redesign`.

---

### Task 1: Scene kit and every scene

**Files:**
- Create: `server/discord/scenes/{theme.ts,parts.tsx,render.ts,index.ts}` and one file per scene family: `question.tsx` (question, reveal, answer), `battle.tsx` (lobby, podium), `quiz.tsx` (quiz result, card, cards done), `listen.tsx`, `profile.tsx` (profile, leaderboard), `lesson.tsx` (lesson, kennismeting, linked), `banner.tsx`
- Create: `scripts/discord-scenes.tsx` (renders every scene with fixture data into a folder given as argv[2] and prints each render time)
- Modify: `server/discord/i18n.ts` (`scenes` section: labels drawn inside pictures and alt-text templates)
- Test: `tests/discord-scenes.test.ts`

**Interfaces:**
- Consumes: `Person`, `Scene`, `SceneTheme`, `ShapeName` (Task 0); `renderPng`, `ogFonts`, `drawable` from `server/og/render.ts`.
- Produces: the scene functions in Shared contracts, plus `renderScene(node: ReactNode, size: { width: number; height: number }, alt: string, name = "scene.png"): Promise<Scene>` (alt clipped to 1024 chars).

Design notes (from the spec and mockups; layouts are yours within them):
- `Stage` uses `boxSizing: "border-box"`. Palette and tiles follow the mockup source (site palette, darker bottom lip, confetti). Shape colours: triangle pink, diamond blue, circle gold (dark text on gold), square mint, hexagon orange, star lilac.
- Answer tiles: 2×2 grid for 4 options, 2×3 for 5–6, two wide blocks for true/false. Prompt and labels auto-size down (but never below the 40 px floor; clamp lines with an ellipsis instead).
- Reveal: wrong tiles translucent, the correct tile full colour with a white ring and a check; `picks` draws up to ~6 avatars per tile then "+N"; `percents` draws "62%" per tile (daily, no avatars); `mine` marks the player's own pick (quiz).
- Lobby: up to 20 avatars then "+N", crown on `hostId`, the 6-digit code large with `site` under it; `ready` shows a "klaar voor de start" variant.
- Themes: `battle` and `quiz` follow the site's battle stage, `checkpoint` and `daily` are gold/sun.
- Banner A: "Battle. / Luister. / Oefen." with the pink/blue/mint tiles; content kept clear of the avatar circle (bottom-left, centre (128,230) r≈104 in 680×240 units) and the "…" button (top-right, centre (617,54) r≈36), scaled for other sizes.

- [ ] **Step 1: Write the failing tests** in `tests/discord-scenes.test.ts`:
  - `every scene renders a 1200-wide PNG with alt text` — loop over one fixture per scene function; assert PNG magic bytes `89 50 4E 47`, IHDR width 1200 (bytes 16–19), `alt.length > 0`.
  - `question alt text names the prompt and every option` — `questionScene({theme:"battle", chips:["Vraag 3 / 10"], prompt:"Wat is X?", kind:"choice", options:["A1","B2","C3","D4"], shapes: shapesFor("mc",4)}, "nl")` → alt contains "Wat is X?", "A1" … "D4".
  - `long text and six options still render` — 300-char prompt, six 120-char options, a name `"Ŝtudent 学生 🎉🎉"`: resolves to a PNG, no throw.
  - `a warm render stays well under a second` — render the question fixture twice; the second takes < 1000 ms.
  - `bannerScene renders at 1360×480` — IHDR width 1360, height 480.
- [ ] **Step 2: Run** `bun test tests/discord-scenes.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `theme.ts`, `parts.tsx` (Stage, Pill, AnswerTile, Avatar, AvatarStack, StatTile, Segments, Confetti, Shape), `render.ts`, then each scene.
- [ ] **Step 4: Run** the tests → PASS; then `bun scripts/discord-scenes.tsx <scratch dir>` and **look at every PNG yourself** (Read tool). Check the 40/30 px floors, nothing clipped, long-text fixtures readable, both banner sizes clear of the avatar and "…" zones.
- [ ] **Step 5: Run** `bun test && bunx tsc --noEmit` → all green.
- [ ] **Step 6: Commit** `feat(discord): picture scenes in the site's style`.

---

### Task 2: Mistake review logic

**Files:**
- Create: `server/discord/review.ts`
- Test: `tests/discord-review.test.ts`

**Interfaces:**
- Consumes: `SessionStore` (`server/discord/context.ts`), `ShapeName`/`shapesFor` (Task 0), the reveal event of `server/live/battle.ts` (`results` per player id: `{ answer, at, correct, points } | null`), the question view used by `server/discord/handlers/battle.ts`, and `QuizSession` from `server/discord/handlers/quiz.ts` (export the type if needed; do not change behaviour).
- Produces: the `review.ts` block of Shared contracts. `BattleQuestionView` is whatever the battle board already holds for the current question (prompt, type, options, answer, explanation); name it and export it.

- [ ] **Step 1: Write the failing tests**:
  - `battle reveal keeps only wrong or missing answers per player` — two players, p1 correct, p2 picked option 0 of an mc question whose answer is 2: `get(code,"p2").items[0]` has `given` = option 0, `givenShape` "triangle", `right` = option 2, `rightShape` "circle"; `get(code,"p1").items` is empty with `played: true`; `get(code,"nobody")` has `played: false`.
  - `a player who did not answer gets given: null`.
  - `true/false mistakes use Waar/Niet waar with their shapes` — answer `true`, given `false`: `rightShape` "diamond", `givenShape` "triangle".
  - `battle reviews expire 30 minutes after the end` — with an injectable clock: available at +29 min, `null` at +31 min.
  - `quizMistakes lists the wrong answers of a session` — mc, fill and order questions; fill shows the typed text, order shows the given order joined with " → ".
  - `MistakeDeck: "nog niet" moves a card to the back, done when all known` and `MistakeDeck: stops after three passes`.
  - `reviewBlocks caps at 10 items and 3500 characters, clips explanations to 280` — 15 mistakes with 1000-char explanations.
- [ ] **Step 2: Run** `bun test tests/discord-review.test.ts` → FAIL.
- [ ] **Step 3: Implement** `review.ts`. Clock injectable (`now = Date.now` parameter or a settable function), so tests don't sleep.
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** `feat(discord): remember mistakes for review`.

---

### Task 3: Icon set, avatars and message builders

**Files:**
- Create: `server/discord/emoji/{icons.ts,sync.ts,index.ts}`, `server/discord/avatars.ts`
- Modify: `server/discord/ui.ts` (add the builders; keep `card()`/`COLOR` until Task 9), `server/discord/bot.ts` (after ready: `void syncEmojis(ready)`; store command ids for `cmd()` on every start, from the PUT response or one `GET applicationCommands` when the hash is unchanged)
- Test: `tests/discord-ui.test.ts`

**Interfaces:**
- Consumes: `ShapeName` (Task 0), `getSync`/`setSync` (Task 0), `getClient()`, `linkForUser()`.
- Produces: the `emoji`, `avatars` and `ui.ts` blocks of Shared contracts, plus pure `planEmojiSync(local: Record<string, string>, remote: { id: string; name: string }[], stored: Record<string, string> | undefined): { upload: string[]; replace: { id: string; name: string }[]; ids: Record<string, string> }`.

Decisions:
- Emoji names: tiles `wr_<TileName>` and `wr_<shape>`; button glyphs `wb_<GlyphName>` and `wb_<shape>` (coloured shape, transparent background). All 128×128 PNG from SVG (lucide icons via `renderToStaticMarkup`, as the mockup does). Content hash = sha1 of the PNG. The stored manifest (`getSync("emoji")`) is name → hash; upload missing names, delete+recreate changed ones, ignore app emojis without our prefixes. Sync runs once per start; failures are recorded with `recordError("emoji", err)` and leave the fallback in place.
- Fallbacks: tiles correct ✅, wrong ❌, xp ✨, streak 🔥, timer ⏱️, trophy 🏆, crown 👑, sparkles ✨, listen 🎧, battle ⚔️, cards 🗂️, lesson 📘, brain 🧠, daily ☀️, players 👥, join ➕, target 🎯, again 🔁, game 🎮, link 🔗; glyphs play ▶️, pause ⏸️, next ⏭️, prev ⏮️, stop ⏹️, join ➕, trophy 🏆, game 🎮, settings ⚙️, brain 🧠, swords ⚔️, chart 📊, review 📝, flip 🔄; shapes triangle 🔺, diamond 🔷, circle 🟡, square 🟩, hexagon 🟧, star ⭐.
- Avatars: `https://cdn.discordapp.com/avatars/{id}/{hash}.png?size=128` (default avatar URL when the user has none); user lookup via `getClient()?.users.cache` then `users.fetch`. Timeout 1.5 s (AbortSignal), LRU of 500 entries for 1 h, failures cached for 5 min as null.
- Keeping the picture on text-only edits (the docs don't settle it): `editKeep` first edits with the gallery still pointing at `attachment://<last.name>` and **no** `files`/`attachments`. It accepts the result when the returned message's gallery item has `media.attachment_id` or an `https://` Discord CDN url. If the edit throws a 400 or the item comes back unresolved, it redoes the edit with `last` re-uploaded (`files` + `attachments: []`) and sets a module flag so later calls re-upload straight away. Log the switch once.
- `sceneMessage`/`sceneEdit` order: media gallery (alt as description) → one Text Display per block → rows. Flags `IsComponentsV2` (+ `Ephemeral`). `allowedMentions: { parse: [] }`.

- [ ] **Step 1: Write the failing tests** in `tests/discord-ui.test.ts`:
  - `planEmojiSync uploads new icons, replaces changed ones and keeps the rest`.
  - `emo falls back to Unicode before sync and after a failed sync` — `emo.txt("correct") === "✅"`, `emo.btn("stop")` is `{ name: "⏹️" }`.
  - `every icon renders a 128×128 PNG` — IHDR check over all names.
  - `avatarDataUri gives up after 1.5 s` — `globalThis.fetch` replaced by a never-resolving promise; resolves `null` in < 2000 ms. Restore fetch after.
  - `avatar cache returns the same data URI without a second fetch`.
  - `sceneMessage puts the picture first with its alt text` — JSON components: `[0].type === 12` (media gallery) with `items[0].description === scene.alt`, then type 10 blocks, then rows; `flags` has bit 15; `files[0].name === "scene.png"`; component count (nested included) ≤ 40.
  - `sceneEdit replaces the picture` — has `attachments: []` and one file.
  - `editKeep keeps the picture when the reference resolves` — fake `edit` returns a message whose gallery item has `attachment_id`; called once, payload has no `files`.
  - `editKeep re-uploads when Discord drops the reference` — first fake call returns an unresolved item; second call has `files` and `attachments: []`; a later `editKeep` re-uploads straight away.
  - `cmd() mentions known commands and falls back to code` — before ids: "`/battle`"; after setting ids: `</battle:123>`.
- [ ] **Step 2: Run** `bun test tests/discord-ui.test.ts` → FAIL.
- [ ] **Step 3: Implement** icons, sync, `emo`, avatars, ui builders, bot.ts hooks.
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green. Render the full icon sheet to a scratch PNG and look at it.
- [ ] **Step 5: Commit** `feat(discord): our own icon set, avatars and picture messages`.

---

### Task 4: Linked Roles and one-click linking

**Files:**
- Modify: `server/db/schema.ts` (+ `discordOauth`), then `bun run db:generate` → `server/db/migrations/0014_*.sql` + meta
- Create: `server/discord/roles/{metadata.ts,oauth.ts,push.ts,index.ts}`
- Modify: `server/lib/game.ts` (`onXpChanged`), `server/discord/identity.ts` (`linkDiscordAccount`, unlink cleanup), `server/discord/routes.ts` (`discordOAuth` app; `roles`/`oauthReady` in the me and admin views), `server/app.ts` (mount `/api/discord/oauth` before `/api/discord`), `server/discord/bot.ts` (on ready: register metadata, set the verification URL, read `redirect_uris`), `server/discord/handlers/misc.ts` (`announceLinked` accepts `rawCode: null`)
- Site: create `src/pages/discord-roles.tsx`, `src/pages/discord-connected.tsx`; modify `src/App.tsx`, `src/components/discord-card.tsx`, `src/pages/admin/discord.tsx`, `src/lib/discord.ts`, `src/locales/{nl,en}.ts`
- Test: `tests/discord-roles.test.ts`, `tests/discord-site.test.tsx`

**Interfaces:**
- Consumes: `encrypt`/`decrypt` (`server/lib/crypto.ts`), `getDiscordConfig()` (`clientId`, `clientSecret`, `token`), `getSync`/`setSync` (Task 0), `env.appUrl`, `env.allowedDomains`, `env.secret`, `announceLinked`.
- Produces:
  - `export function onXpChanged(fn: (userId: string) => void): () => void` in `server/lib/game.ts`; `awardXpOnly` calls every listener after its update (a throwing listener never breaks the award).
  - `export function linkDiscordAccount(userId: string, d: { id: string; username: string; globalName?: string | null; avatar?: string | null; locale?: string | null }): { status: "linked" | "replaced" | "same" | "taken"; previous?: string }` in `identity.ts`; `confirmLinkCode` uses it.
  - `export function metadataFor(userId: string, now?: Date): { level: number; xp: number; streak: number; badges: number; student: 0 | 1 }` (effective streak: 0 when `lastActiveDay` is before yesterday, Amsterdam time; `student` 1 when the email domain is in `env.allowedDomains`).
  - `export function signState(p: { state: string; userId: string; intent: "roles" | "link"; exp: number }): string` / `verifyState(raw: string, now?: number): typeof p | null` (HMAC-SHA256 with `env.secret`).
  - `export async function pushRoles(discordUserId: string): Promise<"pushed" | "unchanged" | "dropped" | "none">`, `export async function dropRoles(discordUserId: string): Promise<void>`.
  - `export function rolesStatus(): { metadata: boolean; verificationUrl: string | null; expectedVerificationUrl: string; redirectUri: string; redirectRegistered: boolean; connected: number }`; `oauthReady()` = client secret set and redirect registered.

Decisions:
- Metadata records (`PUT /applications/{id}/role-connections/metadata`, only when its hash changed; `getSync("roles-meta")`): `level` integer ≥ (type 2) "Level"; `xp` integer ≥ "XP"; `streak` integer ≥ "Dagen op rij"/"Day streak"; `badges` integer ≥ "Badges"; `student` boolean = (type 7) "Windesheim-account gekoppeld"/"Windesheim account linked". Names and descriptions localized (`name_localizations.nl`, base English).
- Verification URL `${appUrl}/discord/roles`, set with `PATCH /applications/@me` `{ role_connections_verification_url }` only when it differs. Redirect URI `${appUrl}/api/discord/oauth/callback`; `redirect_uris` from `GET /applications/@me` is cached at ready and on each admin view.
- `GET /api/discord/oauth/start?intent=roles|link` (logged in): 404 JSON when not `oauthReady()`; else sets cookie `wr_doauth` (HttpOnly, SameSite=Lax, Secure in prod, Path=/api/discord/oauth, 10 min) and 302s to `https://discord.com/oauth2/authorize?client_id…&response_type=code&scope=identify%20role_connections.write&redirect_uri…&state…&prompt=none`.
- `GET /api/discord/oauth/callback` never returns a 500: every failure redirects to `/discord/connected?status=error|taken|cancelled|expired`. Steps per the spec. Tokens stored encrypted; `expires_at` = now + `expires_in`; on a new link (`linked` or `replaced`) call `announceLinked(null, …)`; on `replaced`, `dropRoles(previous)`.
- Push: `PUT /users/@me/applications/{appId}/role-connection` with `Authorization: Bearer <access>`; body `{ platform_name: "Windesheim Readers", platform_username?: <name if user.showOnLeaderboard>, metadata: { level: "3", … } }` (values as strings). Skip when equal to `last_pushed`. Refresh when `expires_at` < now + 60 s; refresh failure with 400/401 → delete the row (`"dropped"`).
- Freshness: subscribe `onXpChanged` once (`startRoles()` from `bootBot`), debounce 60 s per user, only users with a row. Daily at 00:05 Europe/Amsterdam: `pushRoles` for every row, sequentially. Timers `unref()`.
- Unlink (bot `/unlink`, site `DELETE /api/me/discord`, link replaced): `dropRoles` = push `{ metadata: {} }` (best effort), revoke the token (`POST /oauth2/token/revoke`, best effort), delete the row.
- Site: `/discord/roles` (protected like `/discord/link`: login with `from` kept) fetches `/api/me/discord`; when `oauthReady` it sends the browser to `/api/discord/oauth/start?intent=roles`, else explains that the owner still has to finish the setup. `/discord/connected` shows the status in the site's style with "Terug naar Discord" guidance and a link to the profile. Profile Discord card: "Koppel met Discord" (OAuth, when `oauthReady` and not linked) next to the code instructions; "Rollen aanzetten" when linked and `roles` is false. Admin page: a Linked Roles card with ✓/✗ for metadata and verification URL, the redirect URI with a copy button and "Developer Portal → OAuth2 → Redirects", and the 4-step how-to for server admins.

- [ ] **Step 1: Write the failing tests** in `tests/discord-roles.test.ts` (temp DB like the other discord tests; `fetch` replaced per test and restored):
  - `metadataFor: effective streak drops to 0 after a missed day` — lastActiveDay = two days ago, streak 5 → `streak: 0`; yesterday → 5.
  - `metadataFor: student only for Windesheim email domains`.
  - `state: a tampered, expired or foreign state is refused`.
  - `callback: links a new account, stores encrypted tokens and pushes` — fake Discord token/me/push endpoints; row exists; access token in DB ≠ plain value; push body has `platform_name`.
  - `callback: an account linked to someone else → status=taken`, `callback: user cancelled → status=cancelled`, `callback: no state cookie → status=expired`, `callback: replaces the user's previous Discord account and drops its roles`.
  - `push: skips an unchanged payload`, `push: refreshes an expired token first`, `push: a revoked refresh deletes the row`.
  - `unlink drops the role connection` — the push with empty metadata and the revoke were called, the row is gone.
  - `awardXpOnly notifies onXpChanged listeners, a throwing listener doesn't break it`.
  - In `tests/discord-site.test.tsx`: `/discord/connected` renders the ok, taken and error texts; the profile card shows "Koppel met Discord" only when `oauthReady`.
- [ ] **Step 2: Run** `bun test tests/discord-roles.test.ts tests/discord-site.test.tsx` → FAIL.
- [ ] **Step 3: Implement** schema + migration, roles module, routes, identity, game hook, bot hooks, site pages and admin card.
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** in two commits: `feat(discord): Linked Roles and one-click linking (server)` and `feat(discord): Linked Roles pages and admin panel (site)`.

---

### Task 5: Battle

**Files:**
- Modify: `server/discord/handlers/battle.ts`, `server/discord/commands.ts` (`/battle`: drop `questions` and `seconds`), `server/discord/interactions.ts` (route the setup modal submit), `server/discord/i18n.ts` (`battle`, `form`), `server/discord/routes.ts` (only if the admin start route needs the new setup shape)
- Test: `tests/discord-battle.test.ts`, `tests/fixtures/discord-board-check.ts`, `tests/discord.test.ts`

**Interfaces:**
- Consumes: scenes `questionScene`, `revealScene`, `lobbyScene`, `podiumScene` (Task 1); `emo`, `people`, `sceneMessage`, `sceneEdit`, `editKeep`, `note`, `line`, `cmd` (Task 3); `battleReviews` (Task 2); `cid("review","b",code)` (handled by Task 6).
- Produces: `export function battleForm(o: { lesson?: string; reader?: string; last?: BattleSetup; speech: boolean; readers: { id: string; title: string }[]; loc: Loc }): ModalBuilder` and `type BattleSetup = { source: "all" | { lesson: string } | { reader: string }; count: 5 | 10 | 15 | 20; seconds: 10 | 20 | 30 | 60; difficulty: "easy" | "mixed" | "hard"; speak: boolean; lastDouble: boolean; showScoreboard: boolean }`.

Decisions:
- Modal per the spec's five fields. Tempo choices "Snel · 10 s", "Normaal · 20 s", "Rustig · 30 s" (default, `DISCORD_DEFAULT_SECONDS`), "Heel rustig · 60 s"; when voice + speech are on, the Tempo description says the clock starts after reading. Count default 10, difficulty default mixed, extras default: speak on (only offered when TTS works and the server allows speech and the host is in voice), lastDouble off, showScoreboard on. The `lesson`/`reader` option turns field 1 into a Text Display. Readers list: first 24 readers in scope + "Alles door elkaar".
- Custom id of the modal carries the preselect: `cid("battle","form","l",lessonId)` / `("r",readerId)` / `("all")`. Last settings per `guildId:hostDiscordId` in memory (prefill for "Nog een battle", `cid("battle","again",code)`).
- Pictures: lobby (re-render at most every 3 s; text-only joins in between via `editKeep`), countdown (`ready: true`, text "Start <t:R>"), question (pre-rendered for all questions while the lobby fills, like speech), reveal (rendered at reveal time with `people()` picks), podium. Counter text edits keep the picture (`editKeep`, throttle 1.2 s as now).
- Rows: question → one shape-glyph button per option (label clipped ~60), second row Stop (icon-only Danger). Reveal → "Hele stand" (ephemeral full ranking, text) + Stop. Lobby → Doe mee (Success, `emo.btn("join")`), Start (Primary), Speel in de Activity (when in voice), Stop (icon-only Danger), "Op de site" link. End → Bekijk je fouten (`cid("review","b",code)`), Nog een battle (Primary), "Op de site". Stopped → text + Nog een battle.
- "Jouw spel" panel per player: first answer click `reply` (ephemeral panel, remember the interaction + time); later clicks `deferUpdate` and `editReply` through the remembered interaction; when it is ≥ 14 min old the click makes a new panel. Edit every panel at reveal (result, points, place, place change, streak) and at the end (place, XP, new badges, a Bekijk je fouten button). Panel edit failures are swallowed (logged once per battle).
- Mistakes: on every reveal call `battleReviews.reveal(...)` with all player ids; on end/stop `battleReviews.end(code)`.

- [ ] **Step 1: Write the failing tests**:
  - Keep `discord battle board: the host can stop it during questions and reveals` passing (update the fixture's id walk to the new payload shape if needed, never weaken its assertions).
  - `battle form has five fields and the right defaults` — `battleForm({ speech: true, readers: [...], loc: "nl" }).toJSON()`: 5 top-level components; the Tempo radio's default value is "30"; with `lesson` set, component 1 is a Text Display.
  - `/battle has no questions or seconds option` (in `tests/discord.test.ts`).
  - `lobby, question, reveal and podium payloads stay within Discord's limits` — build each with fixture data (20 players, 6 options); ≤ 40 components, ≤ 4000 chars, `toJSON()` doesn't throw.
  - `the Jouw spel panel is one message per player` — fake interactions: first click → `reply` once; second click → `deferUpdate` + `editReply` on the first; with the clock 15 min later → a new `reply`.
  - `a reveal records mistakes for the review` — after a reveal where p2 is wrong, `battleReviews.get(code, p2)` has one item.
- [ ] **Step 2: Run** `bun test tests/discord-battle.test.ts tests/discord.test.ts` → FAIL on the new tests.
- [ ] **Step 3: Implement** the modal, the pictures, rows, panel and mistake recording in `handlers/battle.ts`.
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** `feat(discord): battle setup form, live pictures and your own game panel`.

---

### Task 6: Quiz, flashcards and the mistake review

**Files:**
- Modify: `server/discord/handlers/quiz.ts`, `server/discord/handlers/flashcards.ts`, `server/discord/interactions.ts` (routes `review` and `mcards`), `server/discord/i18n.ts` (`quiz`, `cards`, `review`)
- Create: `server/discord/handlers/review.ts`
- Test: `tests/discord-quiz.test.ts`

**Interfaces:**
- Consumes: `questionScene`, `revealScene`, `answerScene`, `quizResultScene`, `cardScene`, `cardsDoneScene` (Task 1); `emo`, `sceneMessage`, `sceneEdit`, `note`, `line` (Task 3); `reviews`, `battleReviews`, `quizMistakes`, `MistakeDeck`, `reviewBlocks` (Task 2).
- Produces: handling of `cid("review","b",code)` and `cid("review","q",reviewId)`; `onMistakeCards(i)` for the deck's buttons under `cid("mcards", …)`.

Decisions:
- Quiz: question picture (chips "Vraag 2 / 5" + lesson), mc/tf shape buttons, fill "Typ je antwoord" button (existing modal), order items listed in the picture + the existing select modal. Feedback: `revealScene` with `mine` for mc/tf, `answerScene` for fill/order; explanation as a quote block; Volgende/Afronden. Result: `quizResultScene`, buttons Bekijk je fouten (only with mistakes; creates a `reviews` entry), Nog een quiz, "Op de site". Keep saving to `question_result` exactly as now. If a step's render could take > 2.5 s, `deferUpdate` then `editReply`.
- Flashcards: `cardScene` front (Draai om, Primary) and back (FSRS ratings for linked students with their intervals; Nog niet / Ken ik for guests, unchanged logic), `cardsDoneScene` with Meer kaarten + "Op de site".
- Review view: ephemeral text from `reviewBlocks` with `emo.shapeTxt`; "Alles goed!" when empty; "Je speelde niet mee" when `played` is false; expired → `note`. Button "Oefen deze als flashcards" (Primary) starts a `MistakeDeck` session (front: prompt; back: right answer + explanation; Nog niet / Ken ik); no XP; ends with a short "klaar" text.

- [ ] **Step 1: Write the failing tests** in `tests/discord-quiz.test.ts` (fake interactions recording payloads, temp DB with a published lesson like `tests/fixtures/discord-board-check.ts`):
  - `quiz question shows a picture and shape buttons`, `quiz feedback marks your pick and the right answer`, `quiz result offers Bekijk je fouten only after a mistake`.
  - `review: a battle player sees their mistakes, a bystander sees "Je speelde niet mee"`.
  - `mistake flashcards: Nog niet requeues, Ken ik finishes, no XP is awarded` (user_stats.xp unchanged).
  - `every quiz, flashcard and review payload stays within Discord's limits`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** `feat(discord): picture quiz and flashcards, review your mistakes`.

---

### Task 7: Listening and the daily question

**Files:**
- Modify: `server/discord/handlers/listen.ts`, `server/discord/handlers/daily.ts`, `server/discord/commands.ts` (`/daily`: drop `channel`, `hour`, `off`), `server/discord/interactions.ts` (daily modal submit, listen jump select), `server/discord/i18n.ts` (`listen`, `daily`)
- Test: `tests/discord-listen-daily.test.ts`, `tests/discord.test.ts`

**Interfaces:**
- Consumes: `nowPlayingScene`, `listenEndScene`, `questionScene`, `revealScene` (Task 1); `emo`, `people`, `sceneMessage`, `sceneEdit`, `editKeep`, `note`, `line` (Task 3).
- Produces: `export function dailyForm(o: { channelId: string | null; hour: number; enabled: boolean; loc: Loc }): ModalBuilder`.

Decisions:
- Now playing: re-render on chapter change, pause/resume, checkpoint start/end; listener changes at most every 10 s; text line = voice mention + "deel 2 eindigt <t:R>" / "Gepauzeerd" / "Checkpoint loopt…" via `editKeep`. Controls row: prev / pause-or-play (Primary) / next / stop (Danger), icon-only; second row: Checkpoints toggle (Success when on) and "Lees mee op de site"; third row: the jump select (`cid("listen","jump",guildId)`), options "Deel N" for lesson audio, "N · titel" for episodes, max 25 (window around the current part when longer). No Activity button. Checkpoint: `questionScene` theme `checkpoint` + shape buttons + "Sluit <t:R>"; reveal via `revealScene` + explanation; per-player ephemeral result as `note`. End: `listenEndScene` (finished) or text (stopped), buttons Opnieuw + "Op de site".
- Daily: post = `questionScene` theme `daily`, `title` "Vraag van de dag", chips date + lesson; shape buttons; text "12 antwoorden · sluit <t:R>" via `editKeep` (throttle 3 s as now). Answer = ephemeral `note` with correct/wrong icon, right answer, explanation, XP, daily streak. Closed = `revealScene` with `percents` (no picks), explanation, "8 van 12 goed"; 0 answers shows 0% everywhere without dividing by zero.
- `/daily` modal (Manage Server still required): Kanaal = channel select (text + announcement), Tijd = string select 06:00–23:00 (18 options), Aan/Uit = radio. Prefilled from the guild's current settings.

- [ ] **Step 1: Write the failing tests**:
  - `/daily has no options and opens a form with three fields` — `dailyForm(...).toJSON()`: 3 Labels; time options "06:00" … "23:00".
  - `jump select lists "Deel N" for lessons and "N · titel" for episodes, at most 25`.
  - `now-playing, checkpoint and daily payloads stay within Discord's limits`.
  - `daily reveal with no answers shows 0% everywhere`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** `feat(discord): picture listening panel with a jump menu, picture daily question and its form`.

---

### Task 8: Profile, leaderboard, lesson, kennismeting, linking, help, notes and the bot banner

**Files:**
- Modify: `server/discord/handlers/misc.ts`, `server/discord/interactions.ts` (rate-limit/expired/not-yours/error notes via `note`), `server/discord/bot.ts` (banner), `server/discord/i18n.ts` (`profile`, `leaderboard`, `lesson`, `km`, `link`, `help`)
- Delete: `server/discord/cards.tsx` (its users move to scenes)
- Test: `tests/discord-misc.test.ts`

**Interfaces:**
- Consumes: `profileScene`, `leaderboardScene`, `lessonScene`, `kmScene`, `linkedScene`, `bannerScene` (Task 1); `emo`, `people`, `sceneMessage`, `note`, `line`, `cmd` (Task 3); `getSync`/`setSync` (Task 0).
- Produces: `export async function syncBanner(c: Client): Promise<void>` in `bot.ts` (renders `bannerScene({ width: 1360, height: 480 }, "nl")`, calls `c.user.setBanner(png)` only when the PNG hash differs from `getSync("banner")`; errors recorded, never thrown).

Decisions (per the spec's Surfaces): profile picture + Klassement (ephemeral leaderboard) + "Op de site"; leaderboard picture + own rank text (opt-out respected); lesson header picture + key points as text bullets + Quiz/Flashcards/Luister samen (if audio)/"Op de site"; kennismeting picture + weak points text + Quiz + "Oefen op de site"; `/link` text with code/expiry/button (unchanged flow); success (`announceLinked`, code or OAuth) = `linkedScene` + Start een quiz / Flashcards / "Naar je profiel"; `/unlink` text; help = banner picture + command lines with `emo.txt` icons and `cmd()` mentions + Koppel je account + "Op de site". Notes everywhere: plain text with one icon, no box.

- [ ] **Step 1: Write the failing tests**:
  - `profile, leaderboard, lesson, kennismeting, linked and help payloads stay within Discord's limits and start with a picture`.
  - `help mentions commands once their ids are known`.
  - `the leaderboard picture leaves out students who opted out`.
  - `syncBanner uploads once per design` — fake client; second call with the same hash doesn't call `setBanner`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; remove `cards.tsx` and its imports.
- [ ] **Step 4: Run** `bun test && bunx tsc --noEmit` → green.
- [ ] **Step 5: Commit** `feat(discord): picture profile, leaderboard, lesson, kennismeting, linking and help; new bot banner`.

---

### Task 9: Cleanup and release checks (after merging wave 2)

**Files:**
- Modify: `server/discord/ui.ts` (remove `card()`, `COLOR`, `thumbSection`, `bar`, `v2`/`v2edit` once unused), any leftover Unicode emoji in handlers (grep), `README`/docs mention of the redesign if any
- Test: whole suite

- [ ] **Step 1:** `rg -n "card\(|COLOR\.|v2\(|v2edit\(|cards\.tsx" server/discord` → no hits outside `ui.ts`; remove the dead helpers.
- [ ] **Step 2:** `rg -n "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" server/discord --glob '!emoji/**'` → only the fallback table and i18n strings that intentionally keep an emoji (review each).
- [ ] **Step 3:** `bun test && bunx tsc --noEmit && bun run build` → green.
- [ ] **Step 4:** `bun scripts/discord-scenes.tsx <scratch dir>`; look at every picture once more.
- [ ] **Step 5: Commit** `chore(discord): drop the old card helpers`.

Release (controller): merge `feat/discord-redesign` into `main`, tag `v1.5.0`, wait for CI, pin `ghcr.io/silkepilon/windesheim-readers:1.5.0@sha256:<index digest>` in `SilkePilon/homelab` `apps/sites/windesheim-readers/deployment.yaml`, push, wait for Argo, verify `/api/health` (version 1.5.0) and `/api/discord/activity/config`.
