# Discord bot redesign (v1.5.0)

Date: 2026-12-12. Size: project. Builds on the Discord bot shipped in v1.4.0 (`server/discord/`). Mockups are in `2026-12-12-discord-redesign/`.

## Intent
The owner tested the live bot and called the Discord messages "super old Discord". Every message today is a Components V2 **Container with a coloured accent bar**. Inside are Unicode emoji (🟥🟦🟨🟩, ⚔️, 🎧), markdown headings and text-character progress bars (▰▱). The owner asked to **redesign every surface**: it should look good, be interactive, and use more of Discord's current features. Wherever possible it should look like the site (the Speelveld theme).

The owner reviewed the mockups and picked:
- **Direction: picture-first.** Each main moment is a generated picture in the site's style, with Discord's own controls underneath.
- **Extras:** **Review your mistakes** and **Linked Roles**.
  - Not picked: right-click (context-menu) commands and planned sessions (scheduled events). Do not build those.
- **Release:** hold the two v1.4.1 fixes (profile/podium cards cut off; no confirmation in Discord after linking, commit `b110240`). They ship together with this redesign as **v1.5.0**.

## Goals
- **A new look for every bot message**, built from three things:
  1. **Pictures ("scenes")** rendered in the site's style: palette, Fredoka/Nunito, chunky tiles with a darker bottom lip, confetti shapes, and real Discord avatars.
  2. **Our own icon set** (application emojis), replacing every Unicode emoji.
  3. **Native Discord controls**: buttons with our icons, select menus, the newer modal form fields (radio groups, checkboxes, selects), live `<t:…:R>` countdowns, `-#` subtext and command mentions.
- **No accent-bar containers anywhere.** Messages are top-level components.
- **More interactive:**
  - battle setup becomes a real form;
  - each battle player gets one private "your game" panel that updates live;
  - listening gets a jump-to-part menu;
  - `/daily` setup becomes a form.
- **Review your mistakes** after a battle or a quiz, with a button to practise exactly those questions as flashcards.
- **Linked Roles.** Server admins can make roles such as "Level 5+" or "Windesheim account linked" that Discord grants and removes by itself. The same OAuth flow gives one-click linking from the site.

## Non-goals
- No context-menu (right-click) commands and no scheduled events. The owner did not pick them.
- No change to the Activity (the in-call game window). It already uses the site's UI.
- No new learning content and no new game rules. Scoring, XP and badges stay as they are.
- No component embeds or audio-link previews for site links. These are possible later.

## Anti-goals (a failure even if it works)
- **A slow bot.** A click must still feel instant: acknowledged within ~1 s, with the new picture visible within ~2 s.
- **Unreadable on phones or in the light theme.** Pictures carry their own background.
  - A phone shows a 1200 px picture at about 340 px wide, so sizes are set for that.
  - Anything you need to read to play or understand is at least **40 px** at 1200 px wide: prompts, answer labels, names, scores, numbers.
  - Secondary labels (chips, stat labels) are at least **30 px**.
  - Only decoration may be smaller, such as confetti, avatar initials and the counts next to avatar stacks, and the same information must also be in the text line or on the buttons.
  - Layouts adapt where needed: fewer items per picture, or a 2×2 grid instead of 4 tiles in a row.
  - *My call, from the owner's mobile-first preference.* The mockups use smaller chips and labels; the real scenes scale those up.
- **Less accessible than today.** Every picture has alt text (the media-gallery description). Answer text stays on the buttons, so nobody needs to read it from the picture.
- **More channel noise.** Per-player feedback is ephemeral. The number of public messages stays as it is today.
- **Exposing students.** The leaderboard opt-out keeps working. The daily-question reveal shows percentages, never who answered what.

## Constraints
- discord.js 14.28.1 is already installed. It supports:
  - Components V2;
  - Label;
  - RadioGroup, CheckboxGroup and Checkbox (modal-only, inside a Label);
  - string/channel selects in modals;
  - `client.application.emojis` (application emojis: up to 2000, 256 KiB each, no extra permission needed).
- **Components V2 limits:**
  - 40 components per message;
  - 4000 characters of text per message;
  - a modal has at most 5 top-level Labels/Text Displays;
  - a select has at most 25 options.
  - Attachments only show when a component references them (`attachment://name.png`).
- **Interaction tokens** last 15 minutes. After that, a message must be edited with the bot token (the battle board already does this).
- **Rendering** uses the existing satori + resvg pipeline (`server/og/render.ts`). The server is one Bun process that also serves the site and its websockets, so rendering must not stall it (see Rendering).
- **Copy:**
  - All copy goes through `server/discord/i18n.ts` (nl/en).
  - Ephemeral messages follow the person's language. Shared posts follow the server's language (existing rule).
  - The owner's memory rule: never write "KM" in UI copy, only "kennismeting".
- **Bot permissions:** unchanged. The invite already includes Attach Files, Set Voice Channel Status, Use External Emojis, Connect, Speak and Use Embedded Activities.

## Approaches
Three ways were shown to the owner with mockups:
1. **Picture-first (picked).** Generated pictures carry the look; native controls carry the interaction; text is kept for things you read.
   - It is the only way to get the site's fonts, colours and tiles into Discord.
   - Cost: a picture render per state change, plus an upload.
2. **Discord-native.** No pictures: native components with our icons and thumbnails. Lighter, but it still reads as "text in a box", the thing the owner dislikes.
3. **Activity-first.** Everything visual moves into the Activity and chat gets small join cards. Best looking, but everyone must open the Activity, and the read-aloud battles in chat would go away.

## The design

### Principles
- **Pictures for moments you look at or celebrate:** battle, quiz, flashcards, listening, daily question, profile, leaderboard, results, linking success.
- **Text for things you read or study:** explanations, lesson key points, the mistake review, help, errors.
- **Message shape:**
  1. one Media Gallery (one picture, with alt text);
  2. at most one short line of `-#` subtext (live countdowns `<t:…:R>`, counts, the voice channel mention);
  3. action rows.
- **Text-only edits keep the picture.** Pictures are re-rendered only when the *state* changes: a new question, a reveal, a chapter change, a pause, someone joining the lobby, the daily close. Counters such as "3 of 5 answered" live in the text line. Editing them must keep the existing attachment and must not upload a new picture. Check early whether re-referencing `attachment://…` on an edit works or the CDN URL of the existing attachment is needed.
- **Buttons:**
  - Secondary (grey) is the default.
  - Primary (blurple) marks the main action (Start, Draai om, Pause/Play).
  - Success marks joining or a positive toggle; Danger marks stop.
  - Player controls are icon-only.
  - Labels stay short (answer labels are clipped at ~60 characters).
- **Ephemeral notes and errors:** plain text with one of our icons. No box.
- **Command mentions** (`</battle:id>`) appear wherever we tell people to use a command. Ids come from the command sync, cached.

### Icon set (application emojis)
- **Two families**, all 128×128 PNG rendered from SVG at startup. See `icons.png`.
  1. **Tiles**, for text lines and select options. Rounded square in a site colour with a darker bottom lip and a white (or dark-on-gold) glyph:
     - the four answer shapes: pink triangle, blue diamond, gold circle, mint square;
     - correct, wrong, XP, streak, timer, trophy, crown, sparkles, headphones, swords, flashcards (layers), lesson (book), brain, daily (sun), players, join, target, again, game, link.
  2. **Button glyphs**, transparent with a white glyph, so they read on grey and blurple buttons in both themes:
     - play, pause, next, prev, stop, join, trophy, game, settings, brain, swords, chart, review (list-checks), flip;
     - the four answer shapes in their colours (pink triangle, blue diamond, gold circle, mint square).
- **Extra answer options.** If a question has more than 4 options (rare), add shapes for options 5 and 6: an orange hexagon and a lilac star.
- **True/false** uses the site's convention: "Waar" is the blue diamond, "Niet waar" the pink triangle.
- **Sync at bot start.** Diff a manifest of name → content hash against the app's emojis. Upload missing ones and replace changed ones. Keep the id map in memory.
- **Fallback.** If sync fails, every helper falls back to a Unicode emoji, so the bot never breaks.
- **Helpers:**
  - `emo.btn(name)` returns the `{ id, name }` for a button.
  - `emo.txt(name)` returns `<:name:id>` for text.

### Rendering
- **Scene module.** Scenes are satori components in a new `server/discord/scenes/` module.
  - Shared parts:
    - `Stage` (with `boxSizing: border-box`, the v1.4.1 fix);
    - `Pill`, `AnswerTile`, `Avatar`, `AvatarStack`, `StatTile`, `Segments`;
    - the confetti background.
  - Width is 1200 px. Heights vary per scene (~500–700 px).
- **Render call.** `renderScene(node, size, alt)` returns `{ attachment, alt }`. The alt text is built from the same data: the question with its options, or the stats.
- **Avatars:**
  - Discord avatars are fetched as 128 px PNG with a 1.5 s timeout. They are cached as data URIs (LRU of ~500, 1 h).
  - Fallback: a coloured initial circle.
  - Players who joined from the site use their linked Discord avatar if they have one, else the initial.
- **Pre-rendering:**
  - Battle question pictures are pre-rendered while the lobby fills, as speech already is.
  - Reveal pictures depend on the answers, so they render at reveal time.
- **Event-loop budget.** Measure a 1200×660 render first. If one render blocks the event loop for more than ~100 ms, move rendering into a Bun worker (a single worker is enough). Otherwise in-process is fine.

### Surfaces
Every surface below replaces its current `card(...)` view. Copy keys are added to `i18n.ts`.

**Battle** (`handlers/battle.ts`). Mockups: `battle-setup.png`, `battle-question.png`, `battle-reveal.png`.
- **Setup form.** `/battle` opens a modal. The `questions` and `seconds` options are removed from the command. `lesson` and `reader` stay as optional preselects.
  - The modal has five fields:
    1. **Waarover?** A select: "Alles door elkaar" plus each reader of the server, whole.
       - To battle one lesson, use the command's `lesson` option (it has autocomplete over all lessons in scope). The field then becomes a Text Display showing that lesson; the same happens for a `reader` given in the command.
       - *My call:* the app has no notion of a "current week", so the select doesn't guess at lessons.
    2. **Hoeveel vragen?** Radio: 5 / 10 / 15 / 20.
    3. **Tempo.** Radio: Snel 10 s / Normaal 20 s / Rustig 30 s / Heel rustig 60 s. **Default: Rustig 30 s.** The clock starts only after the bot has read the question aloud (v1.4.1 fix: the owner asked for much more time because the reading takes long).
    4. **Moeilijkheid.** Radio: Makkelijk / Gemengd / Moeilijk.
    5. **Extra's.** Checkbox group:
       - "Lees de vragen voor in de call", shown only when TTS is available and the server allows speech;
       - "Dubbele punten bij de laatste vraag" (`points: lastDouble`);
       - "Tussenstand na elke vraag" (`showScoreboard`).
  - Defaults match `DEFAULT_BATTLE_SETTINGS`, except the answer time: 30 s after the reading (`DISCORD_DEFAULT_SECONDS`). Submitting posts the lobby.
  - "Nog een battle" opens the same form, prefilled with the last settings.
- **Lobby picture:**
  - the subject title and setting chips (e.g. "10 vragen · 20 s · gemengd");
  - player avatars (up to ~20, then "+N"), with a crown on the host;
  - the 6-digit code and the site URL, so site players can join.
  - It is re-rendered at most every ~3 s while people join.
  - Text line: the voice channel and who can start.
  - Buttons: Doe mee (success), Start (primary, host or Manage Server), Speel in de Activity (when in voice), Stop (danger, icon-only), and an "Op de site" link.
  - During the 10 s countdown, the text line shows "Start <t:R>". The picture may show a "klaar voor de start" variant.
- **Question picture:**
  - chips: "Vraag 3 / 10", the lesson, "2× punten" when doubled;
  - the prompt;
  - four coloured answer tiles with shapes, like the site's battle stage.
  - Text line: "Sluit <t:R> · 3 van 5 hebben geantwoord" (edits throttled as now, 1.2 s).
  - Buttons: one per option, with its shape glyph and clipped label: up to five in one row, six as two rows of three. Stop sits in its own last row.
- **Reveal picture:**
  - wrong tiles flattened to translucent;
  - the correct tile in full colour with a white ring and a check;
  - per option, the count and the avatars of who picked it;
  - a "3 van 5 goed" pill.
  - Below it:
    - the explanation as a quote;
    - with `showScoreboard`, a top-3 line with the crown icon;
    - "Volgende vraag <t:R>";
    - a "Hele stand" button that shows the full ranking ephemerally, next to Stop.
- **Stop stays on every live board:** lobby, countdown, question and reveal.
  - It is an icon-only Danger button. Only the host or someone with Manage Server can use it; anyone else gets a private note.
  - v1.4.1 fixed this in the current board. The test `tests/discord-battle.test.ts` ("the host can stop it during questions and reveals") must keep passing on the new board.
- **"Jouw spel" panel (new).** One private panel per player:
  - **Created** by the player's first answer click, as an ephemeral reply.
  - **Updated** by later clicks: they `deferUpdate`, and the panel is edited through the first click's token. After ~14 minutes a click makes a fresh panel.
  - **Contents:**
    - after answering: "● Astronomie vastgelegd · 2,4 s";
    - at reveal (from the reveal event's `results`): "Goed! +850 punten · je staat nu 2e (1 omhoog) · 3 op rij", or "Helaas, het was ● Astronomie · je staat 4e";
    - at the end (from the end event's `xp` and `badges`): place, XP and new badges, plus a **Bekijk je fouten** button.
  - This replaces today's per-click "locked in" ephemerals, so a player gets one panel instead of one message per question.
- **Podium picture.** Today's `PodiumCard`, restyled with avatars and gold/silver/bronze blocks.
  - Text: the XP note.
  - Buttons: Bekijk je fouten, Nog een battle (primary), an "Op de site" link.
- **Stopped:** text only, plus "Nog een battle".

**Solo quiz** (`/quiz`, ephemeral, `handlers/quiz.ts`).
- **No setup form.** `/quiz` keeps its `lesson` option, or picks a random lesson. Every Quiz button (on `/lesson`, `/kennismeting`, "Gekoppeld!" and "Nog een quiz") starts the quiz straight away, as today.
- **Question picture:** the same scene as the battle question, without counts. Chips: "Vraag 2 / 5" and the lesson.
  - mc/tf: shape buttons.
  - fill: a "Typ je antwoord" button opens the existing modal.
  - order: the picture lists the shuffled items; the button opens the existing select modal.
- **Feedback picture:** the reveal scene for one player.
  - mc/tf: your pick marked, the correct option highlighted.
  - fill/order: "Jouw antwoord" and "Goed antwoord" panels.
  - The explanation is text below. The button is Volgende / Afronden.
- **Result picture:** a score ring "4 / 5", an XP chip, and a row of mint/pink dots per question.
  - Buttons: Bekijk je fouten (if any), Nog een quiz, and an "Op de site" link.
- **Latency.** If a render can exceed ~2.5 s, `deferUpdate` and edit after.

**Flashcards** (`/flashcards`, ephemeral, `handlers/flashcards.ts`).
- **Front picture:** a white card on lilac with the lesson chip, "Kaart 3 / 10" and a "Nieuw" chip, and the front text large (auto-sized for long text). Button: Draai om (primary).
- **Back picture:** the front small, the back large. The rating buttons stay as now:
  - linked students: FSRS Again/Hard/Good/Easy with intervals;
  - guests: Nog niet / Ken ik.
- **Done picture:** cards reviewed and XP. Buttons: Meer kaarten, and an "Op de site" link.

**Listening** (`/listen`, `handlers/listen.ts`). Mockup: `listening.png`.
- **Now-playing picture:**
  - a cover tile with the lesson code or "Week N";
  - the title and "Deel 2 van 7";
  - a segmented progress bar (finished parts filled, the current part marked);
  - avatars of the people in the voice channel;
  - a "Gepauzeerd" badge when paused.
  - It is re-rendered on chapter change, pause/resume and checkpoint start/end. Listener changes re-render it at most every ~10 s.
- **Text line:** the voice channel mention plus "deel 2 eindigt <t:R>", "Gepauzeerd" or "Checkpoint loopt…".
- **Controls:**
  - icon-only prev / pause-or-play / next / stop;
  - the Checkpoints toggle;
  - a **"Spring naar een deel…" select** (new). It lists the chapters: "Deel N" for lesson audio, whose chapter titles are internal; "N · titel" for episodes.
  - a "Lees mee op de site" link.
  - There is no Activity button here; the Activity is the battle game. This differs from the mockup.
- **Checkpoint:**
  - question picture (gold "Checkpoint" theme), shape buttons, "Sluit <t:R>";
  - reveal: the reveal picture plus the explanation;
  - a per-player ephemeral result.
- **End:** a "Klaar!" picture when finished, or text when stopped. Buttons: Opnieuw, and an "Op de site" link.

**Daily question** (`handlers/daily.ts`).
- **Post:**
  - a picture in the sun/gold theme: "Vraag van de dag", the date, the lesson, the prompt and the option tiles;
  - shape buttons;
  - text "12 antwoorden · sluit <t:R>" (text-only edits, throttled 3 s as now).
- **Answer:** an ephemeral reply with an icon (correct/wrong), the right answer, the explanation, XP and the daily streak.
- **Closed:** a reveal picture with the percentage per option (no avatars), the explanation, and "8 van 12 goed".
- **Setup.** `/daily` opens a modal and its options are removed. Fields:
  - Kanaal: a channel select limited to text and announcement channels;
  - Tijd: a select of 06:00–23:00;
  - Aan/Uit: radio.
  - Manage Server is still required.

**Profile** (`/profile [user]`). Mockup: `profile.png`; the right-click menu in it is out of scope.
- **Picture:**
  - the avatar with a gold level ring and a level badge;
  - the name and a "#4 deze week" pill;
  - "Level 3 · Stagiair" and a level bar;
  - four stat tiles: XP totaal, dagen reeks, XP deze week, badges.
- **Buttons:** Klassement (the leaderboard, ephemeral), and an "Op de site" link.

**Leaderboard** (`/leaderboard`).
- **Picture:** the top 3 on a podium with avatars, ranks 4–10 in a list with avatars and XP, and the week's dates.
- **Text:** your own rank.
- **Button:** an "Op de site" link.
- The opt-out works as today: hidden students are not shown to others.

**Lesson** (`/lesson`).
- **Header picture:** the code (large), title, reader and week, plus chips for the number of terms and "luisterles".
- **Below it:** the key points as text bullets.
- **Buttons:** Quiz, Flashcards, Luister samen (if audio), and an "Op de site" link.

**Kennismeting** (`/kennismeting`, ephemeral).
- **Picture:**
  - the kennismeting name and date with a large "nog 12 dagen";
  - one row per reader with its question count;
  - for linked students, their practice score (from `kmView`).
- **Text:** the weak points.
- **Buttons:** Quiz, and an "Oefen op de site" link.

**Linking** (`/link`, `/unlink`).
- **`/link`:** text with the code, the expiry and the link button. The v1.4.1 flow stays.
- **Success** (the v1.4.1 `announceLinked` path, also used by OAuth linking):
  - a picture "Gekoppeld!" with the Discord avatar and the site name;
  - buttons: Start een quiz, Flashcards, and a "Naar je profiel" link.
- **`/unlink`:** text.

**Help** (`/help`).
- The bot banner as the picture (re-rendered from the banner design).
- The commands as text lines with our icons and clickable command mentions.
- Buttons: Koppel je account, and an "Op de site" link.

**Everything else:**
- Rate-limit, expired, not-yours and error notes become plain text with an icon.
- `/play` is unchanged: it launches the Activity.

### Review your mistakes (new)
- **Collecting:**
  - Battle: each reveal event carries every player's `results`. The Discord battle keeps, per participant id, the wrong answers: question, given answer, correct answer, explanation.
  - Quiz: the session already has `results` and `answers`.
- **ReviewStore.** Kept in memory for 30 minutes after the battle or quiz ends: id → `{ ownerDiscordId, title, items }`. This follows the `SessionStore` pattern.
- **Opening it:**
  - In a battle: from the board's "Bekijk je fouten" button or from your "Jouw spel" panel. The button looks up the clicker's participant id.
    - If you had no mistakes, you get "Alles goed!".
    - If you did not play, you get "Je speelde niet mee".
  - In a quiz: from the result view.
- **View** (ephemeral text, no picture):
  - a heading "Je fouten · 1.1A Bedrijfskunde";
  - per item:
    1. the prompt in bold;
    2. "Jij: ▲ Psychologie";
    3. "Goed: ● Astronomie";
    4. the explanation as `-#` subtext, clipped to ~280 characters.
  - At most 10 items; it must stay within the 4000-character and 40-component limits.
  - Button: **Oefen deze als flashcards** (primary).
- **Mistake flashcards.** A Leitner mini-round using the flashcard scenes:
  - front: the prompt;
  - back: the correct answer and the explanation;
  - Nog niet / Ken ik. "Nog niet" puts the card at the back of the queue. The round ends when all are known, or after 3 passes.
  - No XP, so it can't be farmed.
- **Not saved to the site.** Battle answers are **not** written to `question_result`, and the shared battle engine is unchanged.
  - That table keeps only the latest answer per question and feeds the kennismeting scores. A rushed 10-second battle answer would overwrite a careful quiz answer.
  - The Discord `/quiz` keeps saving its answers, as it does today.
  - *My call:* the mistake review works from memory alone.

### Linked Roles (new)
- **Metadata.** Five records, registered with the bot token via `PUT /applications/{id}/role-connections/metadata`, at startup and only when their hash changed:

  | key | type | name |
  |---|---|---|
  | `level` | integer ≥ | Level |
  | `xp` | integer ≥ | XP |
  | `streak` | integer ≥ | Dagen op rij / Day streak |
  | `badges` | integer ≥ | Badges |
  | `student` | boolean = | Windesheim-account gekoppeld / Windesheim account linked |

  Names and descriptions are localized nl/en. Sign-up is limited to Windesheim email domains (`env.allowedDomains`), so `student` means a verified Windesheim account.
- **Verification URL.** `https://<site>/discord/roles`, set by the bot via `PATCH /applications/@me` (`role_connections_verification_url`) when it differs.
- **OAuth flow** (also one-click linking from the site):
  1. **`/discord/roles`** (a new site page):
     - It asks the visitor to log in if needed. The return path is kept, as the login page already does for `/discord/link`.
     - It then continues to `GET /api/discord/oauth/start?intent=roles|link`.
     - That sets a signed, 10-minute state cookie (state, user id, intent) and redirects to Discord's authorize URL with the scopes `identify role_connections.write` and the redirect `https://<site>/api/discord/oauth/callback`.
  2. **`GET /api/discord/oauth/callback`:**
     1. Check the state against the cookie and the logged-in session.
     2. Exchange the code (with `redirect_uri`) and read `users/@me`.
     3. Link the account with the same rules as `confirmLinkCode`:
        - a Discord account linked to someone else → refused (`DISCORD_TAKEN`);
        - a site user's previous Discord account → replaced.
     4. Store the tokens encrypted (`server/lib/crypto.ts`).
     5. Push the metadata.
     6. If this was a new link, send the "Gekoppeld!" DM.
     7. Redirect to `/discord/connected?status=ok|taken|error`. That page says it worked and, when the flow started on Discord (`/discord/roles` marks it), that the visitor can go back to Discord.
- **New table** `discord_oauth` (migration 0014):

  | column | notes |
  |---|---|
  | `discord_user_id` | PK |
  | `user_id` | FK to user, cascade |
  | `access_token` | encrypted |
  | `refresh_token` | encrypted |
  | `expires_at` | |
  | `scope` | |
  | `last_pushed` | JSON |
  | `updated_at` | |

- **Push.** `PUT /users/@me/applications/{id}/role-connection` with the user's token:
  - `platform_name` "Windesheim Readers";
  - `platform_username` = the site display name, *only* if the student shows on the leaderboard;
  - the metadata.
  - Skip the push when the payload equals `last_pushed`.
  - Refresh an expired access token with the refresh token. If the refresh fails (revoked), delete the row.
- **Keeping it fresh:**
  - `server/lib/game.ts` gets a small listener hook, so `lib` never imports `discord`. `awardXpOnly` fires `onXpChanged(userId)`. The Discord module subscribes and debounces a push per user (~60 s) for users with a `discord_oauth` row.
  - A daily job (~00:05 Amsterdam) re-pushes users whose effective streak dropped. The effective streak is 0 when `lastActiveDay` is before yesterday.
- **Unlinking.** Unlinking from either side (`/unlink`, or the profile page on the site):
  - pushes empty metadata, so roles drop;
  - revokes the token (best effort);
  - deletes the row.
- **Site:**
  - The profile's Discord card gets **"Koppel met Discord"** (OAuth, one click) next to the existing code instructions. When linked without roles it shows **"Rollen aanzetten"**.
  - The admin Discord page gets a **Linked Roles** panel:
    - metadata registered ✓ and verification URL set ✓;
    - the **redirect URL to add in the Developer Portal** (OAuth2 → Redirects), with a copy button. This is a one-time manual step for the owner; the API can't set it;
    - a short how-to for server admins: Server Settings → Roles → a role → Links → Add requirement → Windesheim Readers → e.g. Level ≥ 5.

### Code layout (suggested)
| Path | Purpose |
|---|---|
| `server/discord/scenes/*.tsx` | the pictures, plus `render.ts` |
| `server/discord/emoji/` | icon definitions, sync, `emo` helpers |
| `server/discord/avatars.ts` | avatar fetch and cache |
| `server/discord/review.ts` | ReviewStore, review view, mistake flashcards |
| `server/discord/roles/` | metadata, OAuth start/callback, push, refresh job |
| `server/discord/ui.ts` | drop `card()`/`COLOR` accents; add `sceneMessage(...)` builders |
| `src/pages/discord-roles.tsx`, `src/pages/discord-connected.tsx` | the site pages for Linked Roles and the OAuth result |
| admin Discord page, `src/components/discord-card.tsx` | additions described above |

`server/discord/cards.tsx` is folded into `scenes/`.

### Testing
- **Unit:**
  - scene render smoke tests (valid PNG, size, render time under a generous bound);
  - alt-text builders;
  - the emoji manifest diff (pure);
  - mistake extraction from reveal `results`;
  - the Leitner queue;
  - metadata computation (effective streak);
  - OAuth state sign/verify;
  - callback linking rules (taken / replaced / new);
  - the push payload and skip-if-unchanged;
  - token refresh and revoke (with `fetch` mocked).
- **Payload validity:** build each message with the discord.js builders (`toJSON()` throws on invalid) and assert ≤ 40 components and ≤ 4000 characters.
- **Visual:** a script renders every scene with fixture data, including long texts and 5 options, for a look-over.
- **Existing tests:** update `tests/discord.test.ts` for the command changes (`/battle` options, `/daily` options).
- **Manual smoke test in a real server** (checklist for the owner):
  - a battle with 2 accounts, start to podium;
  - quiz, flashcards, listen, daily;
  - linking by code and by OAuth;
  - a role granted by Linked Roles.

### Rollout
- One release, **v1.5.0**: this branch (`feat/discord-redesign`, on top of `fix/discord-1.4.1`).
- Deploy through the usual tag → CI → homelab digest bump.
- After the deploy, the owner adds the OAuth redirect URL in the Developer Portal; the admin page shows it. Everything else happens by itself: emoji upload, metadata registration and the verification URL.

## Left to the builder
- Exact layouts, sizes and heights of each scene, within the mockups' style.
- Rendering in-process or in a worker (measure first, see Rendering).
- How text-only edits keep the existing attachment.
- Emoji naming and sync bookkeeping, and the Unicode fallback table.
- Throttle values, within the numbers above.
- Copy wording, in the existing tone of `i18n.ts`.
