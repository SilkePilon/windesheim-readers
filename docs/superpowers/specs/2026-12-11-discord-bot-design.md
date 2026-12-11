# Discord bot ("Readers bot") — design

Date: 2026-12-11 · Branch: `feat/discord-bot`

## Intent

Students already study in their class Discord servers. The bot brings the site into those
servers: quizzes and flashcards in chat, live quiz battles in a voice call (spoken questions,
sound effects, buttons to answer, or a full game window inside the call), and listening
sessions where the bot plays the luisterles/weekly episodes in voice with quiz checkpoints.
The site hosts the bot (same Bun process) and admins control it from an admin page.

## What the owner decided (Q&A 2026-12-11)

- For **our students' class servers**, using the site's readers, lessons, audio and questions.
- All four experiences: live battle in a call, listening together, a game window inside
  Discord (Activity), quick solo practice in chat.
- Site control: token + on/off + status, per-server settings, start events from the site,
  stats and logs.
- Linking: **`/link` command with a code**.
- Unlinked people **can play as guests** (no XP, no streaks).
- Language: **follow each user** (nl/en, like the site).
- JS/TS, hosted from the site. Look and theme: the site's wherever possible.
- Build all of it; make remaining decisions myself (owner unavailable).

## Goals / non-goals / anti-goals

Goals
- One process: the bot runs inside `server/index.ts`, starts automatically when enabled,
  and can be started/stopped/reconfigured live from `/admin/discord`.
- Discord battles use **the same battle engine** as the site, so a battle started in
  Discord can also be joined from the site with its 6-digit code (cross-platform).
- Linked students earn XP, streaks, quests and badges exactly as on the site.
- Uses current Discord features: Components V2 (containers, sections, media galleries,
  separators), modals with labels/radio groups, user-installable commands (DMs),
  `LAUNCH_ACTIVITY` interaction responses, Activities (Embedded App SDK), voice with DAVE
  end-to-end encryption, voice-channel status, scheduled daily question.

Non-goals
- Speech-to-answer (voice receive is undocumented and fragile, plus privacy issues).
- Monetization, Social SDK, sharding (1–20 servers), privileged intents.
- Moderation or general-purpose bot features.

Anti-goals (failure even if it "works")
- The bot crashing or crash-looping the website process (IDENTIFY limit 1000/day resets
  the token). Bot errors are contained; restarts back off.
- Leaking student data into Discord: no emails, no real names unless nickname/display name
  the site would show anyway; leaderboard opt-out is respected.
- Guests earning XP or writing rows tied to site users.
- Breaking the site's existing battle protocol or tests.

## Constraints (from research, verified 2026-12-11)

- discord.js 14.28.1 (v15 is dev-only), @discordjs/voice 0.19.2 with @snazzah/davey
  (DAVE is mandatory since 2026-03-01; non-DAVE clients get close 4017).
- No FFmpeg in the image and no native builds wanted: MP3 is decoded with `mpg123-decoder`
  (WASM), resampled to 48 kHz stereo PCM in JS, and Opus-encoded by prism-media with
  `opusscript` (WASM). Transport encryption uses Bun's native `aes-256-gcm`. Verified on
  Bun 1.4.5 in a smoke test.
- Interactions must be answered within 3 s (defer otherwise); interaction tokens live 15 min,
  so long-lived messages (battle board, daily question, listening panel) are edited with the
  bot token through the channel, not the interaction webhook.
- Components V2: max 40 components and 4000 chars of text per message; `content`/`embeds`
  can't be combined with the V2 flag.
- Activities: served through `<app_id>.discordsays.com` with a URL mapping `/` → the site.
  Auth via `authorize` → code → our server exchanges it with the client secret. Cookies of
  the site don't exist there, so Activity calls use a short-lived bearer token we sign.

## Approaches considered

1. **Gateway bot with discord.js inside the Bun process (chosen).** Voice needs the gateway
   anyway; no public interactions endpoint or signature handling; all features in one
   library with Components V2 builders.
2. HTTP interactions endpoint mounted in Hono (discord-hono/Carbon) + separate gateway only
   for voice. Cheaper on rate limits, but two transports and Discord delivers interactions
   to only one of them, so voice-driven flows would get split across both.
3. Separate bot process/container. Isolation, but the owner wants it hosted and controlled
   from the site, and it would need an internal API to reach the battle engine and DB.

## Design

### Server layout (`server/discord/`)

| File | Role |
|---|---|
| `config.ts` | Encrypted settings row `discord` (token, client id, client secret, enabled, public flags). |
| `bot.ts` | Lifecycle: `startBot()`, `stopBot()`, `botStatus()`; backoff on failures; command sync. |
| `commands.ts` | Slash command definitions with nl/en localizations, integration types and contexts. |
| `handlers/*.ts` | One module per feature: link, quiz, flashcards, battle, listen, daily, stats, km, lesson. |
| `ui.ts` | Components V2 builders in the site's look (primary #6B3CF6 accent, gold for wins). |
| `i18n.ts` | Bot copy, nl + en, picked from `interaction.locale` (nl → nl, else en). |
| `identity.ts` | Discord user → site user (linked) or guest; link codes. |
| `guilds.ts` | Per-server settings and readers in scope. |
| `voice/*.ts` | Voice connection per guild, MP3 → PCM → Opus player, TTS cache, sound effects. |
| `events.ts` | Usage log + in-memory error ring buffer for the admin page. |
| `activity.ts` | Activity OAuth exchange, signed activity tokens, Activity WebSocket endpoint. |
| `routes.ts` | `/api/admin/discord/*`, `/api/discord/link`, `/api/discord/activity/*`. |

### Battle engine refactor

`server/live/battle.ts` gets a transport-neutral core: a room holds players with
`id`, `name`, `guest` flag and a set of **sinks** (`{ send(msg) }`). Websocket clients are
one kind of sink; the Discord battle controller subscribes as a room **observer**.
New exported API: `createRoom`, `joinRoom`, `submitAnswer`, `startRoom`, `nextStep`,
`endRoom`, `observeRoom`. Rooms get optional `autoAdvance` (Discord rooms advance from
reveal to the next question by themselves) and `instanceId` (Activity rooms).
Guests (`discord:<snowflake>` ids) never get attempt/XP/badge rows. The site protocol is
unchanged.

### Commands (each localized nl/en)

| Command | Where | What |
|---|---|---|
| `/link` | anywhere | Ephemeral: one-time 8-character code + button to `APP_URL/discord/link?code=…`; the logged-in student confirms on the site. 10 min. |
| `/unlink` | anywhere | Removes the link. |
| `/quiz [lesson]` | anywhere (user install too) | Personal ephemeral quiz, 5 questions, buttons for mc/tf; result card; XP for linked. |
| `/flashcards [lesson]` | anywhere | Linked: due FSRS cards (then new cards of the lesson). Guests: random cards. Reveal → Again/Hard/Good/Easy (linked) or Next. |
| `/battle` | server | Lobby message with Join button; the bot joins the caller's voice channel to read questions and play sounds; answers via buttons; live board edited in place; podium image at the end. Also "Open game in call" button (Activity) and the site code/link. |
| `/listen` | server, in voice | Bot joins voice, plays a lesson audio or weekly episode; control panel (pause/resume, previous/next chapter, stop); optional quiz checkpoint after each chapter. |
| `/play` | server, in voice | Launches the Activity (`LAUNCH_ACTIVITY`). Also the default Entry Point command. |
| `/profile [user]` | anywhere | Level, XP, streak, badges count, rendered as a site-style card image. |
| `/leaderboard` | server | Weekly XP of linked members of this server (respects leaderboard opt-out). |
| `/kennismeting` | anywhere | Countdown to the next kennismeting and its readers; weak spots for linked users. |
| `/lesson <lesson>` | anywhere | Key points of a lesson, with buttons to quiz or listen. |
| `/daily` | server, manage-server perm | Sets the daily question channel/time (also on the site). |
| `/help` | anywhere | What the bot does. |

Lesson/episode options use **autocomplete** over the server's readers.

### Daily question

Per guild a channel and hour (Europe/Amsterdam). A scheduler (minute tick) posts one mc/tf
question from the server's readers. Anyone answers once via buttons (ephemeral feedback);
the message keeps a live count; it closes after 23 h with the answer, explanation and how
many got it right. Linked users get quiz XP (once per day) and a "daily" streak line.

### Listening sessions

One voice session per guild. Sources: lesson audio chapters and weekly episodes (the MP3s
on disk). Player: decode → resample → Opus. Control panel message with buttons; voice
channel status shows what's playing. Checkpoints (default on): after each chapter, a
question from that lesson/week is posted (and spoken when TTS is configured) with 20 s to
answer, then playback continues. Linked listeners who answer earn quiz XP.

### Voice in battles

When the host is in a voice channel the bot joins it. Sounds are synthesized in code (no
assets): lobby blip, countdown ticks, question start, correct/wrong chords, podium fanfare.
Questions are read aloud with the configured "Stem" TTS voice when available; spoken audio
is cached per question+voice under `UPLOAD_DIR/discord-tts/` and pre-generated during the
lobby. Without a TTS key, battles play sounds only.

### Activity (game window in the call)

A second Vite entry `activity.html` → `src/activity/main.tsx`. It uses the Embedded App
SDK: `ready` → `authorize` (scope `identify`) → `POST /api/discord/activity/token` (server
exchanges the code, looks up the link, returns the Discord access token and a signed
activity token) → `authenticate`. Then it opens `/api/discord/activity/ws` (auth message
first) and talks the normal battle protocol; the room is keyed by `instanceId`. The UI reuses
the site's battle Lobby/Play/Results components and theme, with Discord's safe-area insets.
Setup (lesson picker) is limited to the guild's readers.

### Site

- `/admin/discord` (shadcn): connection card (token, application id, client secret, enable
  switch, status: online/offline/error, ping, uptime, guilds, invite link, Activity setup
  checklist with the URLs to paste), servers list with per-server settings (readers,
  daily channel/hour, default language, checkpoints, voice on/off), **start events**
  (battle or listening session into a chosen voice channel), stats (per server: battles,
  quizzes, daily answers, linked users; 14-day activity) and a log (recent events + errors).
- `/discord/link?code=…`: confirm linking for the logged-in student.
- Profile: "Discord" card showing the linked account with an unlink button.

### Data (migration 0013)

- `discord_link(discord_user_id pk, user_id unique fk, discord_name, linked_at)`
- `discord_link_code(code pk, discord_user_id, discord_name, expires_at)`
- `discord_guild(guild_id pk, name, icon, active, settings json, joined_at, updated_at)`
- `discord_daily(guild_id, day, channel_id, message_id, question_id, closed)` pk(guild, day)
- `discord_daily_answer(guild_id, day, discord_user_id, correct, at)` pk(guild, day, user)
- `discord_event(id, guild_id, discord_user_id, kind, detail json, created_at)`; pruned after 90 days.

### Security & privacy

- Token and client secret AES-GCM encrypted with the existing `encrypt()`; never sent back
  to the browser (only "set"/"not set").
- Link codes: 8 chars from an unambiguous alphabet, 10 min, single use, rate-limited.
- Activity tokens: HMAC-SHA256 signed with `APP_SECRET`, 1 h, contain discord id and linked
  user id; the server rechecks the link on use.
- Admin routes behind `requireAdmin`. Bot answers never include emails.
- Display names: linked → the site's `displayName()`; guests → their Discord global name.

## Left to the builder

Exact copy, layout of cards, sound design, the minute-level scheduler details, and the
admin page layout within the site's admin style.
