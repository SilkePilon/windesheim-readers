# Profile Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/profile` as design A: two columns on a PC (from `lg`) and one column on a phone. It gets a purple profile card, six stat tiles, a "Deze week" row, a compact badge showcase with an "Alle badges" drawer/dialog, grouped settings cards, a quiet Account card, and flags on both language toggles.

**Architecture:** One new read-only endpoint, `GET /api/me/profile`, returns this week's XP per Amsterdam day plus three counts. It reuses the badge metric queries. The page is split into focused components under `src/components/profile/`. Pure helpers (week bucketing on the server; recent and "nearly there" badge selection on the client) carry the logic and are unit-tested. The components are checked with `renderToString` tests like `tests/about.test.tsx`.

**Tech Stack:** Bun + Hono + Drizzle/SQLite, React 19 + Vite, Tailwind v4, shadcn/ui (Dialog, Drawer, ToggleGroup), TanStack Query, react-i18next, lucide-react, bun:test.

**Spec:** `docs/superpowers/specs/2026-12-15-profile-redesign-design.md` (visual reference: `docs/superpowers/specs/2026-12-15-profile-redesign/mockups.html`, design A, "Badges: lijst").

## Global Constraints

- Every UI string goes into both `src/locales/nl.ts` and `src/locales/en.ts`. The UI never says "KM" (write "kennismeting").
- Days are Europe/Amsterdam days (`dayKey`, `startOfWeek` from `server/lib/time.ts`), and weeks start on Monday.
- `GET /api/me` and `GET /api/me/badges` keep their current response shape.
- Two columns start at `lg` (1024px). Below that it is one column in this order: profile card, stats 1–3, stats 4–6, Deze week, Badges, Discord, Profiel, App, Info, Account.
- Use the Speelveld look: chunky `0 4px 0 var(--chunky)` shadows, `rounded-[20px]` cards, Fredoka headings, Nunito body text. Use the token colours (`primary`, `primary-shade`, `warning`, `gold`, `track`, …), never new hex values, except the flag SVGs and the existing Discord blurple.
- Every icon is from lucide-react. No emoji in the UI.
- Never build or restart the demo from this checkout (it runs from `../windesheim-readers-demo`).

## Review Focus

1. **A brand-new user** (no badges, no progress, no XP this week): the profile renders without errors. "Recent behaald" shows its empty line, "Bijna binnen" is hidden, all seven days are unfilled, and the counts show 0. Pinned in Task 1 (`profileOverview` for a fresh user) and Task 4 (`recentBadges` / `nearlyThere` with an empty list).
2. **XP near Amsterdam midnight and in DST weeks:** an event at 23:30 UTC on Sunday 29 March 2026 belongs to Monday 30 March in Amsterdam, and the week always has exactly 7 days, Monday to Sunday. Pinned in Task 1 (`weekDays` / `bucketWeek` tests).
3. **Every badge earned, or none with progress above 0:** "Bijna binnen" is hidden and never shows a 0/N row. Pinned in Task 4.
4. **Long content at 360px wide** (a long email under "Uitloggen", a 24-character nickname, English labels in the segmented toggles): no horizontal page scroll. Toggles may wrap under their label. Checked by hand in Task 7 at 360px, with `overflow-wrap:anywhere` on the email.
5. **The left column is taller than the window at `lg`:** it must not be cut off. It is only sticky when it fits (`lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`, or not sticky at all). Checked by hand in Task 7 with a 700px-tall window.

---

### Task 1: `GET /api/me/profile` (week XP + counts)

**Files:**
- Create: `server/lib/profile.ts`
- Modify: `server/lib/badges.ts` (export one counts helper next to `METRIC`, around lines 79–110)
- Modify: `server/routes/learn.ts` (add the route after `.get("/me/badges", …)`, around line 207)
- Test: `tests/profile-api.test.ts`

**Interfaces:**
- Produces (server): `weekDays(today: string): string[]` (7 day keys, Monday→Sunday, for the week containing `today`); `bucketWeek(events: { createdAt: Date; amount: number }[], today: string): { day: string; xp: number }[]`; `profileOverview(userId: string): Promise<ProfileOverview>`; in badges.ts `profileCounts(u: string): Promise<{ cards: number; quizzes: number; masteredLessons: number }>`.
- Produces (wire): `GET /api/me/profile` returns `{ today: string; week: { day: string; xp: number }[]; stats: { cards: number; quizzes: number; masteredLessons: number } }`.

- [ ] **Step 1: Write the failing tests** in `tests/profile-api.test.ts`. They use `runMigrations()` and `db` directly, as in `tests/account-api.test.ts`.
  - `weekDays("2026-12-17")` equals `["2026-12-14", …, "2026-12-20"]`, and `weekDays("2026-12-14")` (a Monday) starts with itself.
  - `weekDays("2026-03-29")` (a Sunday, the DST day) equals `["2026-03-23", …, "2026-03-29"]`.
  - `bucketWeek` with events at `2026-03-29T23:30:00Z` (amount 5) and `2026-03-30T10:00:00Z` (amount 7), and today `"2026-03-31"`: day `"2026-03-30"` has xp 12, and the result has length 7.
  - `bucketWeek([], "2026-12-17")` gives 7 entries, all with xp 0.
  - `profileOverview` for a freshly inserted user returns `stats` `{ cards: 0, quizzes: 0, masteredLessons: 0 }`, `today === dayKey()` and a week of length 7.
  - `profileOverview` after inserting 3 `xp_event` rows with reason `"card"` (now): `stats.cards === 3`, and today's entry has xp equal to the sum of their amounts.

- [ ] **Step 2: Run the tests and check that they fail**
  Run: `bun test tests/profile-api.test.ts`
  Expected: FAIL, because `server/lib/profile` can't be found.

- [ ] **Step 3: Implement.**
  - `profileCounts` reuses `METRIC.cards`, `METRIC.quizzes` and `masteryBadges(await lessonMasteries(u)).mastered`. Don't copy those queries.
  - `profileOverview` selects `{ createdAt, amount }` from `xp_event` where `userId = u and createdAt >= startOfWeek()`, then buckets them with `bucketWeek(rows, dayKey())`. It runs this in parallel with `profileCounts`.
  - The route is `.get("/me/profile", async (c) => c.json(await profileOverview(c.get("user").id)))`.

- [ ] **Step 4: Run the tests and the type check**
  Run: `bun test tests/profile-api.test.ts && bun run typecheck`
  Expected: PASS, with no type errors.

- [ ] **Step 5: Commit** with `feat(profile): GET /api/me/profile with week XP and counts`.

### Task 2: Client data hook

**Files:**
- Modify: `src/lib/types.ts` (add `ProfileOverview`)
- Modify: `src/lib/queries.ts` (`qk.profile`, `useProfileStats`)

**Interfaces:**
- Consumes: the wire shape from Task 1.
- Produces: `interface ProfileOverview { today: string; week: { day: string; xp: number }[]; stats: { cards: number; quizzes: number; masteredLessons: number } }`; `qk.profile = ["me", "profile"] as const`; `useProfileStats(): UseQueryResult<ProfileOverview>`.

- [ ] **Step 1: Add the type, the key and the hook.** The hook is `useQuery({ queryKey: qk.profile, queryFn: () => api.get<ProfileOverview>("/me/profile") })`. The key sits under `["me"]`, so `useInvalidateProgress` refreshes it without any change.
- [ ] **Step 2:** Run `bun run typecheck`. Expected: PASS.
- [ ] **Step 3: Commit** with `feat(profile): useProfileStats query`.

### Task 3: Flags and a shared LanguageToggle (profile + login)

**Files:**
- Create: `src/components/flag.tsx`
- Create: `src/components/language-toggle.tsx`
- Modify: `src/pages/login.tsx:222-237` (replace the inline `role="group"` toggle)
- Test: `tests/language-toggle.test.tsx`

**Interfaces:**
- Produces: `Flag({ locale }: { locale: "nl" | "en" })`, an `aria-hidden` 20×14 inline SVG in a `rounded-[4px] overflow-hidden` span with `shadow-[0_0_0_1px_rgb(0_0_0/0.08)]`. NL is three stripes, `#ae1c28` / `#fff` / `#21468b`. EN is the Union Jack (copy the SVG from `mockups.html`, constant `GB`, with a component-unique `clipPath` id via `useId()`).
- Produces: `LanguageToggle({ onChange, className }: { onChange?: (l: "nl" | "en") => void; className?: string })`. It renders the segmented look from the spec (`bg-background` track with 3px padding; the selected item is `bg-card text-primary shadow-[0_2px_0_var(--chunky)]`; items are at least 34px tall). It calls `setLocale(l)` and then `onChange?.(l)`. Each button has `aria-pressed` and a flag before its label ("Nederlands" / "English", untranslated, as now). The group's `aria-label` is `t("profile.language")`.

- [ ] **Step 1: Write the failing test.** `renderToString` the `LanguageToggle` with i18n set to `nl`, following `tests/about.test.tsx`. Expect `aria-pressed="true"` on the Nederlands button, `aria-pressed="false"` on English, two `<svg` elements, and the labels "Nederlands" and "English".
- [ ] **Step 2:** Run `bun test tests/language-toggle.test.tsx`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement both components** and switch `login.tsx` to `<LanguageToggle className="mt-4" />`.
- [ ] **Step 4:** Run `bun test tests/language-toggle.test.tsx && bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(ui): flags on the language toggle, shared by login and profile`.

### Task 4: Badge showcase and the "Alle badges" view

**Files:**
- Create: `src/lib/badge-showcase.ts`
- Create: `src/components/profile/badge-showcase.tsx`
- Create: `src/components/profile/all-badges.tsx` (holds what is now `BadgeSection` / `BadgeGroup` from `src/pages/profile.tsx:178-230`)
- Modify: `src/locales/nl.ts`, `src/locales/en.ts` (the `profile` block)
- Test: `tests/badge-showcase.test.ts`

**Interfaces:**
- Consumes: `useBadges()` (`BadgeStatus[]`), `BadgeIconTile` and `BadgeCell` from `src/components/game/badge-tile.tsx`, `BADGES` and `BADGE_CATEGORIES` from `@shared/badges`.
- Produces: `recentBadges(list: BadgeStatus[], n = 6): BadgeStatus[]` (earned only, `earnedAt` descending); `nearlyThere(list: BadgeStatus[], n = 3): BadgeStatus[]` (locked badges with `progress.value > 0`, sorted by `value/target` descending, ties in catalogue order); `BadgeShowcase()` (the whole Badges card); `AllBadges({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void })`.

- [ ] **Step 1: Write the failing tests** for the pure helpers:
  - `recentBadges` on a list with 8 earned badges of different dates returns the 6 newest, newest first, and never includes a locked badge.
  - `recentBadges([])` returns `[]`.
  - `nearlyThere` returns, in order, the badges at 9/10, 5/7 and 2/3; excludes a 0/50 badge and earned badges; returns `[]` when every badge is earned.
- [ ] **Step 2:** Run `bun test tests/badge-showcase.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the helpers and `BadgeShowcase`.**
  - Header: "Badges" with a muted `badgeCount`, and on the right a link-style button "Alle badges" with a ChevronRight icon that opens `AllBadges`.
  - "Recent behaald": rows in `grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-[18px] gap-y-2.5`. Each row has a `BadgeIconTile` (`size-[46px] rounded-[14px]`), the name (`badges.<id>.name`) and the subline `` `${t(`badgeCategories.${cat}`)} · ${rtf}` ``. `rtf` is `Intl.RelativeTimeFormat(i18n.language, { numeric: "auto" })`, picking days, weeks or months from the difference.
  - Empty state: `profile.noBadgesYet`.
  - "Bijna binnen": rows with a medal, the name, the category on the left, `value / target` on the right, and a 7px progress bar. Hidden when `nearlyThere` is empty.
  - Loading: skeleton rows with the same height.
- [ ] **Step 4: Implement `AllBadges`.**
  - A Dialog when `matchMedia("(min-width: 768px)")` matches and a Drawer otherwise, using the same live matchMedia pattern as `src/components/feedback/feedback-sheet.tsx`.
  - Title: `profile.allBadges` plus the count, and a close button.
  - A horizontally scrolling chip row: `profile.allCategories` ("Alles" / "All") plus the 9 `badgeCategories`, each a button with `aria-pressed`.
  - A scrollable body with the moved `BadgeGroup` sections (category title, count, `BadgeCell` grid, `grid-cols-4 sm:grid-cols-6`), filtered by the selected chip.
- [ ] **Step 5: Add the strings** to nl and en:
  - `recentlyEarned`: "Recent behaald" / "Recently earned"
  - `almostThere`: "Bijna binnen" / "Almost there"
  - `allBadges`: "Alle badges" / "All badges"
  - `allCategories`: "Alles" / "All"
  - `noBadgesYet`: "Nog geen badges. Je eerste is dichtbij, kijk hieronder." / "No badges yet. Your first one is close, see below."
- [ ] **Step 6:** Run `bun test tests/badge-showcase.test.ts && bun run typecheck`. Expected: PASS.
- [ ] **Step 7: Commit** with `feat(profile): badge showcase and all-badges drawer`.

### Task 5: Profile card, stat tiles and "Deze week"

**Files:**
- Create: `src/components/profile/profile-card.tsx`
- Create: `src/components/profile/stat-tiles.tsx`
- Create: `src/components/profile/week-card.tsx`
- Modify: the locales (`profile` block)
- Test: `tests/profile-cards.test.tsx`

**Interfaces:**
- Consumes: `Me` (from `useMe`) and `ProfileOverview` (Task 2).
- Produces:
  - `ProfileCard({ me }: { me: Me })`.
  - `StatTiles({ items }: { items: { icon: LucideIcon; value: number | null; label: string; tone?: "warning" }[] })`. `null` renders a pulsing skeleton number.
  - `WeekCard({ data, streak, weekXp }: { data: ProfileOverview | undefined; streak: number; weekXp: number })`.

- [ ] **Step 1: Write the failing test.** `renderToString` `WeekCard` with `data.today = "2026-12-17"` and a week whose xp is `[120, 0, 80, 40, 0, 0, 0]`, in `nl`. Expect:
  - 7 `role="listitem"` elements;
  - 3 elements with `data-state="done"`, 1 with `data-state="missed"` (Tuesday), 3 with `data-state="future"`, and exactly one `data-today`;
  - the text "3 van 7 dagen gestudeerd";
  - the labels "ma" … "zo" from `Intl.DateTimeFormat("nl", { weekday: "short", timeZone: "UTC" })` on the day keys at `T12:00:00Z`.
  Also `renderToString` `ProfileCard` and expect "Naar level 13" and "340 / 600 XP" for `level: 12, intoLevel: 340, levelSize: 600`.
- [ ] **Step 2:** Run `bun test tests/profile-cards.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **ProfileCard:** `bg-primary text-primary-foreground shadow-[0_5px_0_var(--primary-shade)] rounded-[20px] p-4`. The avatar is a white `PlayerAvatar` with `text-primary`. The level bar is a gold fill (`bg-gold shadow-[inset_0_-3px_0_var(--gold-shade)]`) on a `bg-white/20` track, with `progress` as its width.
  - **StatTiles:** a 3-column grid of `Card`s, each with a small icon (`text-primary`, or `text-warning-shade dark:text-warning` for `tone: "warning"`).
  - **WeekCard:** the title is `profile.thisWeek`, with a Flame icon and `profile.streakDays` on the right. Day states:
    - done: `bg-warning` with a white Flame and `shadow-[inset_0_-4px_0_var(--warning-shade)]`;
    - missed: `bg-track`;
    - future: a dashed `border-2 border-track`;
    - today: `outline-3 outline-warning outline-offset-3`.
    Each item has an aria-label like `` `${weekdayLong}, ${t("profile.dayStudied", { xp })}` ``, or `profile.dayNotStudied`. The footer is `profile.daysStudied` and `profile.weekXp`. While `data` is undefined, show 7 pulsing track circles.
- [ ] **Step 4: Add the strings** (nl / en):
  - `toLevel`: "Naar level {{n}}" / "To level {{n}}"
  - `thisWeek`: "Deze week" / "This week"
  - `streakDays`: "{{n}} dagen streak" / "{{n}}-day streak"
  - `daysStudied`: "{{n}} van 7 dagen gestudeerd" / "{{n}} of 7 days studied"
  - `weekXp`: "{{n}} XP deze week" / "{{n}} XP this week"
  - `dayStudied`: "gestudeerd, {{xp}} XP" / "studied, {{xp}} XP"
  - `dayNotStudied`: "niet gestudeerd" / "not studied"
  - `cardsReviewed`: "Kaarten herhaald" / "Cards reviewed"
  - `quizzes`: "Quizzen" / "Quizzes"
  - `lessonsMastered`: "Lessen beheerst" / "Lessons mastered"
  - Keep `longest`, but use a new `longestStreak`: "Langste streak" / "Longest streak".
- [ ] **Step 5:** Run `bun test tests/profile-cards.test.tsx && bun run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** with `feat(profile): profile card, stat tiles and this-week card`.

### Task 6: Settings cards and the Account card

**Files:**
- Create: `src/components/profile/settings-cards.tsx` (`ProfileSettings`, `AppSettings`, `InfoSettings`, `AccountCard`; it also takes over `NicknameRow`, `SettingRow`, `InstallRow` and `ThemeRow` from `src/pages/profile.tsx:232-343`)
- Modify: `src/components/account-rows.tsx` (`DeleteAccountRow` gets the quiet look; `ExportRow` gets a ChevronRight)
- Modify: the locales (`profile` block)

**Interfaces:**
- Consumes: `LanguageToggle` (Task 3); `PrivacyRow`, `ExportRow` and `DeleteAccountRow` (existing).
- Produces:
  - `ProfileSettings({ me, patch }: { me: Me; patch: (body: Record<string, unknown>) => Promise<void> })`
  - `AppSettings({ patch })`
  - `InfoSettings()`
  - `AccountCard({ email, onSignOut }: { email: string; onSignOut: () => void })`
  - `SettingsGroup({ title, children })` is the card shell: a `Card` with `gap-0 py-1.5` and an `h3` of `px-4 pt-2 pb-0.5 text-xs font-extrabold text-muted-foreground`.

- [ ] **Step 1: Implement `NicknameRow` in its stacked form.** The label and the `profile.nicknameHint` subline take the full width. Under them is a full-width field: `h-11 rounded-[12px] border-2 border-track bg-background px-3`, `focus-within:border-primary`, with a Pencil icon. The CharCounter, the validation, the error and the save button behave exactly as now. The hint replaces the old `title` tooltip.
- [ ] **Step 2: Implement the rest of the settings.**
  - Leaderboard switch with the `profile.leaderboardHint` subline.
  - `AppSettings`: `LanguageToggle` with `onChange={(l) => patch({ locale: l })}`; a theme `ToggleGroup type="single"` with Sun / Moon / Monitor → `light | dark | system`, labelled `profile.themes.*`; and `InstallRow`. The segmented controls get `flex-wrap` in their row so they can drop under the label at 360px.
  - `InfoSettings`: the about link and `PrivacyRow`.
- [ ] **Step 3: Implement `AccountCard`.**
  - Title `profile.account`.
  - A sign-out row: LogOut icon in `text-primary`, label `nav.signOut`, the email as a muted subline with `overflow-wrap:anywhere`, and a ChevronRight.
  - `ExportRow`.
  - `DeleteAccountRow` restyled to `text-[13px] font-semibold text-muted-foreground min-h-[46px]`, with a muted Trash2 icon and `hover:text-danger focus-visible:text-danger`. Its dialog flow doesn't change.
- [ ] **Step 4: Add the strings** (nl / en):
  - `groupProfile`: "Profiel" / "Profile"
  - `groupApp`: "App" / "App"
  - `groupInfo`: "Info" / "Info"
  - `account`: "Account" / "Account"
  - `leaderboardHint`: "Anderen zien je XP en level" / "Others see your XP and level"
  - Change `nicknameHint` to "Zo heet je op de ranglijst en in battles. Leeg = je voornaam." / "Your name on the leaderboard and in battles. Empty = your first name."
  - `profile.themes.system` becomes "Auto" in nl and "Auto" in en.
- [ ] **Step 5:** Run `bun run typecheck && bun test tests/account-api.test.ts`. Expected: PASS. The export and delete flows are unchanged.
- [ ] **Step 6: Commit** with `feat(profile): grouped settings cards and a quiet account card`.

### Task 7: Assemble the page

**Files:**
- Modify: `src/pages/profile.tsx` (rewrite `ProfilePage` and `ProfileSkeleton`; it keeps `patch` and `signOut`)
- Modify: `src/components/discord-card.tsx` (drop the section `mt-8`; keep the heading as an h2 at `text-base`)

**Interfaces:**
- Consumes: everything from Tasks 2–6.

- [ ] **Step 1: Lay out the page.**
  - `<Page wide>` with a `flex flex-col gap-4 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start lg:gap-6` container holding two column wrappers. Each wrapper is `contents lg:flex lg:flex-col lg:gap-[18px]`. Each child gets an `order-N lg:order-none` class that sets the phone order from Global Constraints.
  - Left column: ProfileCard, StatTiles 1–3, ProfileSettings, AppSettings, InfoSettings, AccountCard.
  - Right column: StatTiles 4–6, WeekCard, BadgeShowcase, DiscordCard.
  - The left wrapper gets `lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto` and padding for the chunky shadows (Review Focus 5). If the inner scroll feels wrong in the browser, drop sticky.
- [ ] **Step 2: Rebuild `ProfileSkeleton`** with the purple card and six tile placeholders at their real sizes, in the same grid.
- [ ] **Step 3: Remove dead code from `profile.tsx`**: `BadgeSection`, `BadgeGroup`, the old `StatTile`, `SELECT`, and the old rows that moved in Task 6. Keep `profile.longest` in the locales only if something else still uses it (`grep -rn "profile.longest\"" src`).
- [ ] **Step 4: Verify.**
  Run: `bun run typecheck && bun test && bun run build && bun run budget`
  Expected: all pass, and the bundle stays within its budget.
- [ ] **Step 5: Check by hand** with `bun run dev` from this checkout (not the demo). Look at 360px, 768px, 1280px, and 1280×700 (Review Focus 5), in light and dark mode, in nl and en. Check:
  - the order on a phone;
  - no horizontal scroll at 360px with a long email (Review Focus 4);
  - Alle badges opens as a drawer on a phone and as a dialog on a PC;
  - the theme and language toggles save;
  - the nickname saves and still shows its error;
  - the login page toggle shows flags;
  - a fresh account shows the empty states (Review Focus 1).
- [ ] **Step 6: Commit** with `feat(profile): two-column profile page (design A)`.
