# Profile page redesign

Date: 2026-12-15. Size: project (one new read endpoint, a rebuilt page, several new components). Mockups: [`2026-12-15-profile-redesign/mockups.html`](2026-12-15-profile-redesign/mockups.html). Build **design A** with the **"Badges: lijst"** option.

## Intent
The profile page is too long. Its badge section shows all 51 badges in 9 category grids. On a PC the page stays a narrow column and wastes the width. The settings are one long mixed card, and "Uitloggen" and "Account verwijderen" are loud red rows in the middle of everyday settings. The redesign keeps the page short, uses the width on a PC, stays good on a phone, and adds a bit more about the student's progress.

## Goals / non-goals / anti-goals
- Goals:
  - two columns on a PC and one column on a phone;
  - a compact badge showcase on the profile, with the full collection behind "Alle badges";
  - settings split into small grouped cards, with the account actions in their own card at the bottom;
  - new on the profile: a level progress bar, three more stats and a "Deze week" row;
  - flags on the language toggle, both on the profile and on the login page.
- Non-goals:
  - no change to how badges are earned or to the badge catalogue;
  - no settings page of its own (settings stay on the profile);
  - no change to what DiscordCard does (link, unlink, roles); it only moves.
- Anti-goals:
  - the profile must not grow long again: no full badge grid on the page itself;
  - no complex charts. The 16-week heatmap was tried in the mockups and rejected as too busy.

## Approaches
- **Design A, profile column on the left (chosen).** On a PC there is a sticky left column with the purple profile card, stats and all settings cards. The right column shows more stats, "Deze week", badges and Discord. The owner picked this one.
- Design B: a full-width purple banner, progress on the left and settings in a narrow right column. Not chosen, but A borrows its purple profile card.
- Design C: a narrow profile card with a stats list, and the settings as a 2×2 grid. Not chosen.
- For the "Recent behaald" labels, three styles were compared: list rows, medals without names, and names on one line. **List rows were chosen.** The owner said the names under the medals looked off, and list rows match the "Bijna binnen" rows.

## Layout
- The page uses the wide width: `Page wide` (max-w-6xl) instead of `max-w-xl md:max-w-3xl lg:max-w-4xl`.
- **From `lg`: two columns.** The left column is about 340px and sticky (`top` under the app header). The right column takes the rest.
  - Left column: profile card, stat tiles 1–3, settings cards (Profiel, App, Info), Account card.
  - Right column: stat tiles 4–6, Deze week, Badges, Discord.
- **Below `lg`: one column, in this order.** Profile card, stats 1–3, stats 4–6, Deze week, Badges, Discord, Profiel, App, Info, Account. The settings must come after the badges on a phone, even though they sit in the left column on a PC. The builder chooses how: for example, column wrappers with `display: contents` and `order` on phones, or rendering in two places with responsive classes. The DOM order must still read sensibly for screen readers.

## Parts

### Profile card (purple)
- The card uses `bg-primary` with the `--primary-shade` chunky shadow and white text. The avatar is white with primary-coloured initials.
- It shows the name, then "Level N · <level title>" as now.
- **Level progress bar:** "Naar level N+1" on the left and "intoLevel / levelSize XP" on the right. The bar is a gold fill on a translucent white track. `/me` already returns `intoLevel`, `levelSize` and `progress`.

### Stat tiles
- There are six tiles in two rows of three, styled like the current StatTile with a small coloured icon above the number:
  1. Totaal XP (`stats.xp`)
  2. Streak (`stats.streak`, warning colour, flame icon)
  3. Langste streak (`stats.longestStreak`)
  4. Kaarten herhaald (metric `cards`)
  5. Quizzen (metric `quizzes`)
  6. Lessen beheerst (metric `masteredLessons`)
- Tiles 4–6 load separately (see Data) and show a skeleton until they arrive.

### Deze week
- The card header is "Deze week", with "🔥-icon N dagen streak" on the right (a lucide Flame icon, not an emoji).
- It has seven day bubbles, Monday to Sunday of the current week in Europe/Amsterdam time. Each bubble has its short day name under it (ma di wo do vr za zo, or Mo Tu … in English).
  - A day with XP is a filled warning-orange circle with a white flame and the chunky inner shade.
  - A past day without XP is a plain track circle.
  - A future day is a dashed outline.
  - Today gets a warning-coloured ring around it, whether it is filled or not.
- The footer reads "**4** van 7 dagen gestudeerd" on the left and "**320** XP deze week" on the right (`stats.weekXp`).

### Badges card
- The header is "Badges 19 / 51", with an "Alle badges ›" link button on the right.
- **Recent behaald:** the last 6 earned badges, newest first, as list rows in a responsive grid (about `minmax(210px, 1fr)`). Each row has a 46px medal (BadgeIconTile), the badge name, and under it "<category> · <relative time>", for example "Battle · 2 dagen geleden". Relative time uses `Intl.RelativeTimeFormat` in the current locale.
- **Bijna binnen:** the 3 locked badges with the highest `progress.value / progress.target` (only those above 0). Each row has a medal, the name, "<category>" on the left and "value / target" on the right, and a thin progress bar.
- Empty states: with no earned badges, "Recent behaald" shows one line saying the first badge is close and points to the "Bijna binnen" list. When "Bijna binnen" has no candidates, that part is hidden.
- Tapping a row opens the same detail popover the BadgeCell has today. The builder can reuse it or leave the rows static. Static is acceptable.

### Alle badges
- On a phone it opens as a drawer (vaul `Drawer`); on a PC as a `Dialog`, using the same matchMedia pattern as `feedback-sheet.tsx`.
- The title is "Alle badges 19 / 51" with a close button.
- A horizontally scrolling row of category chips sits under the title: "Alles", then the 9 categories (`badgeCategories.*`). "Alles" is selected by default.
- The body has one section per category: the category name, its "earned / total" count, and a grid of the existing `BadgeCell` tiles. The tiles keep their progress bars and detail popovers. The body scrolls inside the drawer or dialog.
- The current `BadgeSection` and `BadgeGroup` move into this component. The profile no longer renders them.

### Settings cards
Each group is its own Card with a small muted heading (h3, 12px, extra bold). The rows look like today's rows, with `border-t-2 border-background` between them.
- **Profiel**
  - **Bijnaam:** the label is on top, with the hint ("Zo heet je op de ranglijst en in battles") under it in muted text. Under that is a **full-width** input with a pencil icon, a visible 2px border and a `bg-background` fill. The CharCounter, the validation (`nicknameProblem`), the error text and the green save button keep working as now. Only the layout changes.
  - **Toon mij op de ranglijst:** the switch as now, with a muted subline "Anderen zien je XP en level".
- **App**
  - **Taal:** a segmented toggle `[🇳🇱 Nederlands | 🇬🇧 English]` that saves through `setLocale` and `PATCH /me` as now.
  - **Thema:** a segmented toggle `[☀ Licht | ☾ Donker | 🖥 Auto]` (lucide Sun, Moon, Monitor) that maps to next-themes `light | dark | system`.
  - **App installeren:** kept, and still only shown when install is possible.
  - Segmented toggle look: a `bg-background` track with 3px padding. The selected item is `bg-card` with primary text and a 2px chunky shadow; the others are muted. Each item is at least 34px tall. On a narrow phone the toggle may wrap under its label. Use the `toggle-group` UI component or plain buttons with `aria-pressed`.
- **Info:** "Over deze app ›" and "Privacy en voorwaarden ›" (the existing `PrivacyRow`).
- **Account** (always the last card in the left column):
  - "Uitloggen ›", with the user's email as a muted subline under it. It is a normal row with an icon in primary colour, not red.
  - "Download mijn gegevens ›" (the existing `ExportRow`).
  - "Account verwijderen": a quieter row with a muted trash icon and smaller muted text. It turns danger-coloured on hover and focus. It keeps the existing `DeleteAccountRow` confirmation flow. Only its look changes.

### Flags
- A new `Flag` component renders inline SVG flags for `nl` (three horizontal stripes) and `en` (Union Jack). Each is 20×14px with 4px rounded corners and a faint 1px inset outline so the white stripe shows on white. They are decorative (`aria-hidden`).
- A shared `LanguageToggle` is used both in the App settings card and on the login page (`src/pages/login.tsx`, the `role="group"` toggle), so the two look the same.

### Discord
- The existing `DiscordCard` goes at the bottom of the right column (below the badges) on a PC, and after the badges on a phone. Its own top margin is removed. The rest stays as is.

## Data
- `GET /api/me` stays as it is. It already has the level progress, streaks, `weekXp` and the earned badges ordered by `earnedAt` desc.
- `GET /api/me/badges` stays as it is (array shape unchanged, for clients that haven't reloaded). The showcase and the "Alle badges" view use it.
- **New: `GET /api/me/profile`** (the name is the builder's call). It returns:
  ```json
  { "week": [{ "day": "2026-12-14", "xp": 120 }, … 7 entries, Mon→Sun],
    "stats": { "cards": 612, "quizzes": 38, "masteredLessons": 7 } }
  ```
  - `week`: XP summed per Amsterdam day (`dayKey`) for the current week (`startOfWeek()` up to and including Sunday). Future days are returned with `xp: 0`; the client tells them apart from past days by comparing with today's `day`. Return `today` too, so the client doesn't compute Amsterdam time itself.
  - `stats`: the same counts as the badge metrics (`METRIC.cards`, `METRIC.quizzes`, and `masteryBadges(lessonMasteries(u)).mastered`). Export a small helper from `server/lib/badges.ts` rather than copying the queries.
  - It is read-only and cheap: one indexed range read of the week's `xp_event` rows (on `(user_id, created_at)`), bucketed per Amsterdam day in JS (SQLite has no time zones; a week is at most a few thousand rows), plus the three counts.
- Client: a `useProfileStats()` query hook next to `useBadges`. `useInvalidateProgress` also invalidates it.

## Copy (nl / en)
All new strings go into `src/locales/nl.ts` and `en.ts`: Deze week / This week, "{{n}} van 7 dagen gestudeerd" / "{{n}} of 7 days studied", "{{n}} XP deze week" / "{{n}} XP this week", "{{n}} dagen streak", Naar level {{n}} / To level {{n}}, Kaarten herhaald / Cards reviewed, Quizzen / Quizzes, Lessen beheerst / Lessons mastered, Recent behaald / Recently earned, Bijna binnen / Almost there, Alle badges / All badges, Alles / All, group headings Profiel / App / Info / Account, the nickname hint, the leaderboard subline, theme names Licht / Donker / Auto. Day abbreviations come from `Intl.DateTimeFormat(locale, { weekday: "short" })`. Following the existing rule, the UI never says "KM".

## Accessibility
- The day bubbles are a list. Each has an aria-label such as "maandag, gestudeerd, 120 XP".
- The segmented toggles use `aria-pressed` (or radio semantics through toggle-group) and have visible focus rings.
- Focus is trapped in the Alle badges drawer or dialog and returns to the button that opened it.
- The sticky left column is only sticky from `lg` up, and only when it fits the viewport height. If it is taller than the screen it scrolls normally (the builder can use `max-h` with overflow, or drop sticky).

## Testing
- Server: a bun test for the new endpoint: per-day sums across an Amsterdam midnight, Monday as the start of the week, future days at 0, and the counts matching the badge metrics.
- Client: a type check, and a manual check at 360px, 768px and 1280px in light and dark mode. Also check that tiles 4–6 and "Deze week" show skeletons and not a layout jump.

## Calls made by Claude (check these)
- Stat tiles 4–6 are cards, quizzes and lessons mastered. "Battles gewonnen" from the mockup is dropped to keep two rows of three.
- Extra stats come from a new endpoint instead of changing `/me/badges`'s shape.
- "Bijna binnen" shows 3 badges and "Recent behaald" shows 6.
- Two columns start at `lg` (1024px), because the app's side rail takes space at `md`.
- The old `ProfileSkeleton` grows to cover the new profile card and the six tiles.

## Left to the builder
- How the phone order and PC columns are done in the DOM.
- Whether the "Recent behaald" rows open the badge popover.
- The endpoint name, and whether the week data and stats share one endpoint.
