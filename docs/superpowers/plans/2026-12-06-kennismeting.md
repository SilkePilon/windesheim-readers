# Kennismeting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace "Learn the whole reader" with a Kennismeting (KM) page: an Ans/DPD-style practice table across all KM readers, a practice KM, flashcards, exam summaries, weekly episodes, and an import of real KM scores from DPD.

**Architecture:**
- Pure KM rules live in `shared/km.ts`, server read models and actions in `server/lib/km.ts` + `server/routes/km.ts`, and the client in `src/pages/km*.tsx` + `src/components/km/`.
- Practice reuses the in-memory quiz sessions and `POST /questions/:id/check`, which keeps `question_result` = the latest answer.
- DPD is read by speaking its Blazor Server protocol directly (`server/lib/dpd/`).

**Tech Stack:** Bun + Hono, Drizzle (SQLite, migrations via `bun run db:generate`), React 19 + Vite, TanStack Query, shadcn/ui, i18next, bun:test, AI SDK (`generateText` + `Output`), `@msgpack/msgpack` (new, DPD only).

**Spec:** `docs/superpowers/specs/2026-12-06-kennismeting-design.md`. The reference behaviour is `docs/superpowers/specs/2026-12-06-kennismeting-km5-reference.html`. Read both before any task.

## Global Constraints
- **No "KM" in user-facing copy** (user directive 2026-12-06): write "Kennismeting", "Proef kennismeting", "Kennismeting 4"; en "Knowledge test", "Practice knowledge test". Code identifiers and routes keep `km`.
- Branch `kennismeting` (on top of `home-redesign`). Commit after every task, with a message ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Strings:** every UI string in both `src/locales/nl.ts` and `src/locales/en.ts`. The activity names stay Dutch in both: Analyseren, Adviseren, Ontwerpen, Realiseren, Manage & Control. Short labels: Ana, Adv, Ont, Rea, M&C, Tot.
- **Activity values:** `analyseren | adviseren | ontwerpen | realiseren | manage_control`.
- **KM question:** `question.type = "mc"` with exactly 4 options. No other question counts anywhere in the KM.
- **Colour bands** by `correct / answered`:

  | Share correct | Colour |
  |---|---|
  | ≤ 0.60 | `rgb(69,148,211)` |
  | > 0.60 and < 0.75 | `rgb(141,204,107)` |
  | ≥ 0.75 and < 0.85 | `rgb(105,194,115)` |
  | ≥ 0.85 and < 1 | `#45b97c` |
  | 1 | `rgb(33,175,132)` |
  | not practised | neutral |

  Cell text is `#0e1c28` on coloured fills in both themes.
- **Students:** they only ever see published readers and `ready` lessons. Admins see everything.
- **Days** are Europe/Amsterdam via `server/lib/time.ts` (`dayKey`, `startOfDay`). A KM `date` is ms at 00:00 Amsterdam.
- **XP:** `XP.quizCorrect` (10) per correct KM answer. The first 100 KM answers per user per day count fully; later ones 0.1×. No mastery changes from KM practice.
- **DPD:** the pasted link, token, `ap-auth` cookie and circuit data are never written to the DB, logs, error reports or feedback items.
- **UI:**
  - shadcn/ui + the existing chunky style (`Card`, `Button` variants `chunky*`), mobile-first;
  - check at 390 px and 1440 px, light and dark;
  - no horizontal page scroll (the KM table may scroll inside its card).
- `bun run typecheck` and `bun test` pass at the end of every task. `bun run build && bun run budget` stays within budget at the end of each phase.

## Review Focus
1. **A KM reader is unpublished (or a lesson leaves `ready`) after the KM was set up.** For students, it must vanish from the table, practice, cards, summary and episodes, and stay for admins. The test goes in Task 7.
2. **A KM reader with no KM questions, or only untagged ones.** Its row shows `–` in activity cells and Totaal counts the untagged ones; Proef-KM uses what exists and never errors. Test in Task 7.
3. **`finish` called twice, with another user's session, or after the session expired.** XP is awarded at most once; a foreign or expired session gives 400. Test in Task 8.
4. **Pasted DPD links with spaces, newlines, the safelinks wrapper, an already-used or expired token, or a non-DPD host.** The first three normalise. Used or expired gives "link verlopen" and nothing is stored. Any other host gives 400. Tests in Tasks 17 and 18.
5. **Phone width 360 px.** The six-item dock (Home, Review, KM, Battle, Leaderboard, Profile) and the KM table stay usable without page overflow. Screenshot check in Tasks 9 and 20.

---

## Phase 0: Feedback sheet

### Task 1: Floating feedback card on desktop

**Files:**
- Modify: `src/components/game/feedback-sheet.tsx`
- Test: `tests/feedback-sheet.test.tsx` (new)

**Interfaces:** Consumes / Produces: none (same props).

- [ ] **Step 1: Write the failing test.** `renderToString(<FeedbackSheet tone="success" title="Goed" nextLabel="Volgende" onNext={() => {}} />)`. The `[data-slot=feedback-sheet]` element's class contains `md:inset-x-auto`, `md:bottom-4`, `md:max-w-2xl` and `md:rounded-[26px]`, and still contains `inset-x-0 bottom-0` (mobile).
- [ ] **Step 2:** Run `bun test tests/feedback-sheet.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the md+ classes.**
  - Centre with `md:left-1/2 md:-translate-x-1/2` and `md:w-[calc(100%-2rem)]`.
  - Add the chunky shadow `md:shadow-[0_6px_0_var(--chunky)]` and drop the inner `max-w-2xl` padding wrapper's width at md (the card is now the width).
  - Make the spacer height `height + 16` at md (use `matchMedia('(min-width: 768px)')` in the existing layout effect).
- [ ] **Step 4:** Run `bun test tests/feedback-sheet.test.tsx && bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Screenshot check.** Lesson quiz at 1440 px: the card is at most 672 px wide and centred. At 390 px: unchanged full-width sheet.
- [ ] **Step 6:** Commit `fix(quiz): answer feedback is a floating card on desktop`.

---

## Phase 1: KM core

### Task 2: Shared KM rules (`shared/km.ts`)

**Files:**
- Create: `shared/km.ts`
- Test: `tests/km-shared.test.ts`

**Interfaces:** Produces:

```ts
export const ACTIVITIES = ["analyseren","adviseren","ontwerpen","realiseren","manage_control"] as const;
export type Activity = (typeof ACTIVITIES)[number];
export const ACTIVITY_NAME: Record<Activity, string>;   // "Analyseren" … "Manage & Control"
export const ACTIVITY_SHORT: Record<Activity, string>;  // "Ana" … "M&C"
export type Band = "low" | "mid" | "good" | "great" | "top" | "none";
export const BAND_COLOR: Record<Exclude<Band, "none">, string>; // the five spec colours
export function kmBand(correct: number, answered: number): Band;
export function isKmQuestion(type: string, data: { type: string; options?: unknown[] }): boolean;
export interface KmLite { id: string; date: number }
export function pickActiveKm<T extends KmLite>(kms: T[], todayStart: number): T | null;
export function weakCells(cells: { key: string; correct: number; total: number }[], minTotal: number, limit?: number): string[]; // share < 0.75, lowest first, default limit 3. For practice cells, callers pass `answered` as `total`.
export function dailyFactor(answeredBefore: number): number; // < 100 → 1, else 0.1
export function subjectCode(dpdSubject: string): string; // initials of the words ("Gebruikersinteractie" → "GI" via a fixed map for the 5 known subjects, else first 2 letters uppercased)
```

- [ ] **Step 1: Write the failing tests.**
  - `kmBand(0,0) === "none"`; `kmBand(3,5) === "low"` (0.6); `kmBand(5,7) === "mid"`; `kmBand(17,22) === "good"`; `kmBand(7,8) === "great"`; `kmBand(2,2) === "top"`.
  - `isKmQuestion("mc",{type:"mc",options:[1,2,3,4]})` is true. It's false with 3 options and false for `"tf"`.
  - `pickActiveKm` with KMs dated yesterday / in 3 days / in 10 days returns the 3-day one. With only past KMs it returns the most recent. With `[]` it returns null. A KM dated today counts as upcoming.
  - `weakCells`: entries with total < minTotal are excluded, entries with share ≥ 0.75 are excluded, the order is ascending by share, and the limit is respected.
  - `dailyFactor(99) === 1`, `dailyFactor(100) === 0.1`.
  - `subjectCode("Infrastructuur")==="IN"`, `"Gebruikersinteractie"→"GI"`, `"Software"→"SO"`, `"Organisatieprocessen"→"OP"`, `"Hardware Interfacing"→"HI"`.
- [ ] **Step 2:** Run `bun test tests/km-shared.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `shared/km.ts`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): shared KM rules`.

### Task 3: Schema and migration (new tables and columns)

**Files:**
- Modify: `server/db/schema.ts`
- Create: `server/db/migrations/0010_*.sql` (generated)
- Test: `tests/km-schema.test.ts`

**Interfaces:** Produces the tables below as Drizzle exports, as in the spec §1:

| Export | Columns |
|---|---|
| `schema.question.activity` | `text("activity").$type<Activity>()`, nullable |
| `schema.kennismeting` | `id` pk, `name`, `date` int, `dpdNumber` int nullable, `createdAt` |
| `schema.kennismetingReader` | `kmId` fk cascade, `readerId` fk cascade, `questions` int default 20, `position` int, `dpdSubject` text; pk (kmId, readerId) |
| `schema.kmDay` | `userId` fk cascade, `day` text, `answered`, `correct`, `xp` ints default 0; pk (userId, day) |
| `schema.dpdResult` | `userId` fk cascade, `km` int, `subject` text, `activity` text, `correct`, `total`, `fetchedAt`; pk (userId, km, subject, activity) |
| `schema.readerSummary` | `readerId` pk fk cascade, `status`, `error`, `markdown`, `generatedAt`, `provider`, `model`, `sourceSnapshot` json |
| `schema.user.dpdEmail` | text, nullable |
| `schema.cardReview.lastRating` | int, nullable |

Settings key `"km"` (in the existing `setting` table) holds `{ dpdImport: boolean }`. No schema change is needed for it.

- [ ] **Step 1: Write the failing test.** After `runMigrations()`, `PRAGMA table_info` shows the new columns and tables with the names above.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Edit `schema.ts`, run `bun run db:generate`, and check the SQL only adds (no drops in this migration).
- [ ] **Step 4:** Run `bun test tests/km-schema.test.ts && bun run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): schema for kennismetingen, activity tags, DPD results, summaries`.

### Task 4: Activity tags (generation + backfill job)

**Files:**
- Modify: `server/ai/pipeline.ts` (quiz zod items at :137–178, inserts at :234–282)
- Create: `server/ai/tag-questions.ts`
- Modify: `server/routes/admin.ts` (two routes)
- Modify: `server/ai/pipeline.ts` `recoverInterruptedJobs` (reset a stuck tagging status)
- Test: `tests/tag-questions.test.ts`

**Interfaces:**
- Consumes `ACTIVITIES` (Task 2).
- Produces:
  - `tagStatus(readerId): Promise<{ tagged: number; total: number; running: boolean; error: string | null }>`, where `total` counts all questions of the reader;
  - `startTagging(readerId, opts: { all?: boolean }): boolean`, which is false when already running;
  - `GET /admin/readers/:id/tags` → `tagStatus`, and `POST /admin/readers/:id/tags` `{ all?: boolean }` → 202 (409 when running).
  - Running state: a module-level `Set<string>` plus an in-memory last error per reader (no table).

- [ ] **Step 1: Write the failing tests** (with `AI_STUB=1`):
  - after `startTagging` and awaiting completion, every question of a seeded reader has an `activity` in `ACTIVITIES`;
  - calling it twice while running returns false the second time;
  - `{ all: false }` leaves already-tagged questions unchanged;
  - an unknown id returned by the (stubbed) model is ignored.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In the pipeline: add `activity: z.enum(ACTIVITIES).describe(<the five one-line definitions from spec §2>)` to each question item, and write `activity` on insert.
  - In `tag-questions.ts`: batches of 40 `{ id, prompt, options, answer, lessonTitle }` go to `getModel("generation")` with `Output.object({ schema: z.object({ tags: z.array(z.object({ id: z.string(), activity: z.enum(ACTIVITIES) })) }) })`. The stub, when `aiStubEnabled()`, returns `"analyseren"` for every id.
- [ ] **Step 4:** Run `bun test tests/tag-questions.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): HBO-i activity tags on questions`.

### Task 5: Admin Kennismetingen API

**Files:**
- Create: `server/routes/admin-km.ts` (mounted at `/api/admin/kennismetingen` in `server/app.ts` before `/api/admin`)
- Modify: `server/lib/input.ts`
- Test: `tests/admin-km-api.test.ts` (style of `tests/reader-learn-api.test.ts`: real server, magic-link login)

**Interfaces:**
- Produces `input.kmBody = z.object({ name: line(80), date: z.number().int(), dpdNumber: z.number().int().min(1).max(50).nullable(), readers: z.array(z.object({ readerId: id, questions: z.union([z.literal(20), z.literal(40)]), dpdSubject: line(80) })).min(1).max(10) }).strict()`, with a refine: exactly one reader has the highest `questions`, and reader ids are unique.
- Routes (admin only):
  - `GET /` → `{ kms: AdminKm[], dpdImport: boolean }`, with `AdminKm = { id, name, date, dpdNumber, active: boolean, readers: { readerId, title, questions, position, dpdSubject }[] }`;
  - `POST /` and `PATCH /:id` with `kmBody` (positions = array order);
  - `DELETE /:id`;
  - `PUT /settings` with `{ dpdImport: boolean }`.
- Produces `defaultDpdSubject(course: string | null, title: string): string`, in `server/lib/km.ts` (created here, extended in Task 7): the course with a trailing ` BC\d+`/`BC\d+` removed, else the title.

- [ ] **Step 1: Write the failing tests:**
  - a student gets 403;
  - an admin creates a KM with 2 readers (40 + 20) and it's listed with `active: true`;
  - two readers at 40 gives 400;
  - an empty `readers` array gives 400;
  - PATCH reorders positions;
  - DELETE removes it and its reader rows;
  - `PUT /settings` round-trips;
  - `defaultDpdSubject("Organisatieprocessen BC1","x")==="Organisatieprocessen"`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the routes, `kmBody` and `defaultDpdSubject`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): admin API for kennismetingen`.

### Task 6: Admin UI (settings section + reader tagging control)

**Files:**
- Create: `src/components/admin/km-settings.tsx`, `src/components/admin/tag-questions-card.tsx`
- Modify: `src/pages/admin/settings.tsx` (render `<KmSettings />` as a new section), `src/pages/admin/reader.tsx` (render `<TagQuestionsCard readerId />` in the structure tab)
- Modify: locales (`admin.km.*`, `admin.tags.*`)

**Interfaces:** Consumes the Task 4 and Task 5 routes.

- **KM list:** a `Card variant="flat"` per KM with name, date, reader titles (current subject marked "40") and an `active` badge. Buttons: Edit, Delete (`AlertDialog`), and "Nieuwe kennismeting".
- **Edit dialog:**
  - name; date (an input type=date, converted to Amsterdam 00:00 ms through a client helper `amsterdamMidnight(yyyyMmDd)`); DPD number (prefilled from the trailing digits of the name);
  - published readers as rows with a checkbox, a 20/40 `ToggleGroup`, a DPD subject `Input` (prefilled with `defaultDpdSubject` logic mirrored client-side) and up/down buttons.
- **Switch** "DPD-import aan".
- **TagQuestionsCard:** "Vragen getagd: {tagged} / {total}", with the buttons "Tag de rest" and "Alles opnieuw taggen" (confirm). While running it polls every 3 s and shows the error inline.

- [ ] **Step 1: Implement** both components and their locale keys (nl + en).
- [ ] **Step 2:** Run `bun run typecheck && bun test`. Expected: PASS.
- [ ] **Step 3: Manual check.** `scripts/e2e/dev.sh start` → admin → settings: create a KM with 2 readers, edit, delete. On the reader page, run tagging (`AI_STUB=1`) until 100%.
- [ ] **Step 4:** Commit `feat(km): admin settings for kennismetingen and question tagging`.

### Task 7: KM read model and `GET /km`

**Files:**
- Modify: `server/lib/km.ts`
- Create: `server/routes/km.ts` (mounted at `/api` in `server/app.ts`)
- Modify: `server/lib/reader-learn.ts`: move `visibleReader` to `server/lib/visibility.ts`, re-exported from the old file until Task 11
- Test: `tests/km-api.test.ts`

**Interfaces:**
- Consumes Tasks 2, 3 and 5.
- Produces (types in `shared/km.ts`, so the client imports the same ones):

```ts
export interface KmReader { readerId: string; title: string; subject: string; code: string; questions: number; current: boolean }
export interface KmCell { readerId: string; activity: Activity | null; total: number; answered: number; correct: number } // activity null = untagged
export interface KmView {
  km: null | { id: string; name: string; date: number; daysTo: number; past: boolean };
  readers: KmReader[];
  cells: KmCell[];
  wrong: number; practised: number; lastCorrect: number; totalQuestions: number;
  weak: { source: "dpd" | "practice"; cells: { readerId: string; activity: Activity; label: string; count: number }[] };
  dpd: null | { fetchedAt: number; kms: DpdKm[] }; // filled in Task 18; null until then
  dpdImport: boolean;
  summaries: string[];  // readerIds with a ready summary (Task 14; [] until then)
  episodes: KmEpisodes[]; // Task 13; [] until then
  resume: null | { readerId: string; week: number }; // Task 13; null until then
}
export interface DpdKm { km: number; totals: Record<Activity, { correct: number; total: number } | null>; subjects: { subject: string; cells: Record<Activity, { correct: number; total: number } | null> }[] }
export interface KmEpisodes { readerId: string; episodes: { week: number; title: string; durationSec: number; positionMs: number; listenMs: number; done: boolean }[] }
export async function kmView(user: User, now?: Date): Promise<KmView>; // server/lib/km.ts
export async function kmQuestionIds(user: User, km: { id: string }, filter: { readerId?: string; activity?: Activity }): Promise<{ id: string; readerId: string; activity: Activity | null }[]>;
```

- `GET /km` → `KmView`.
- **Cells:** one SQL query joining KM readers → ready lessons → KM questions (mc, `json_array_length(options)=4`) ← left join `question_result` for the user, grouped by reader and activity.
- **Weak:** practice source via `weakCells(minTotal 3 on answered)`. The DPD source is wired in Task 18.

- [ ] **Step 1: Write the failing tests** (seed: a KM with 2 readers, tagged and untagged mc4 questions, one mc with 3 options, one tf, one unpublished reader in the KM, one pending lesson):
  - a student sees only the published reader's row; the admin sees both;
  - mc with 3 options and tf are not counted;
  - untagged questions appear as a cell with `activity: null`;
  - after answering through `POST /km/practice` + check (Task 8 helper; until then, insert `question_result` rows directly), `answered/correct` reflect the latest `lastCorrect`;
  - with no KM: `{ km: null }`;
  - with only a past KM: `km.past === true`;
  - a reader with zero KM questions gives no cells and no error.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement `kmView`, `kmQuestionIds` and the route.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): KM table read model`.

### Task 8: Practice sessions and XP

**Files:**
- Modify: `server/routes/learn.ts` (`QuizSession` gets `kmId?: string`; `createQuizSession` gets an `extra.kmId`; the reader-session fields are removed in Task 11)
- Modify: `server/routes/km.ts`, `server/lib/input.ts`
- Test: `tests/km-practice-api.test.ts`

**Interfaces:**
- Consumes `kmQuestionIds` and `dailyFactor`.
- Produces:
  - `input.kmPractice = z.discriminatedUnion("kind", [ {kind:"proef"}, {kind:"cell", readerId, activity: z.enum(ACTIVITIES)}, {kind:"reader", readerId}, {kind:"weak"}, {kind:"wrong"}, {kind:"ids", ids: z.array(id).min(1).max(200)} ])`.
  - `POST /km/practice` → `{ sessionId, title, questions: KmQuestion[] }`, with `KmQuestion = { id, prompt, options: string[], readerId, activity: Activity | null, lessonCode, pages: [number, number] }`. The order is shuffled server-side, and options stay in their stored order (the client shuffles).
  - Proef-KM takes `min(reader.questions, available)` per reader.
  - `ids` must all be KM questions, else 400.
  - `POST /km/practice/:sessionId/finish` → `{ answered, correct, xp }`.
    - It awards `sum over answers in order: XP.quizCorrect × dailyFactor(answeredToday + i)` for correct ones, rounded, upserts `km_day`, and deletes the session, so a second call gives 400.
    - It fires `quiz_submit {pct, lessonId}` only when answered ≥ 5, with `lessonId` = the lesson that has the most questions in the round.

- [ ] **Step 1: Write the failing tests:**
  - each kind returns only KM questions of visible readers;
  - Proef-KM counts per reader are `min(questions, available)`;
  - a check through the existing `/questions/:id/check` with the KM `sessionId` works and updates `question_result`;
  - finish awards `10 × correct` and then 400 on a second call;
  - another user's sessionId gives 400;
  - with `km_day.answered = 98` and 4 correct answers, the XP is `10+10+1+1 = 22`;
  - `kind:"wrong"` returns exactly the questions whose `lastCorrect = false`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): practice sessions with capped XP`.

### Task 9: KM page, table, nav and home card

**Files:**
- Create: `src/pages/km.tsx` (route `/km`, tabs via the search param `?tab=oefentoets|kaarten|samenvatting|luisteren`)
- Create: `src/components/km/km-table.tsx`, `src/components/km/practice-panel.tsx`, `src/components/km/km-header.tsx`, `src/components/km/km-home-card.tsx`
- Modify: `src/lib/queries.ts` (`qk.km = ["km"]`, `useKm()`), `src/lib/types.ts` (re-export the `shared/km` types), `src/components/shell/nav-core.ts` (key `"km"`, `{ to: "/km", key: "km", icon: ClipboardCheck }` after `path`), `src/App.tsx`, `src/lib/warm-up.ts` (`km` loader), `src/pages/home.tsx` (replace `ReaderLearnCard` with `KmHomeCard`), locales (`nav.km`, `km.*`)
- Test: `tests/km-table.test.tsx`, `tests/nav-items.test.ts` (update the key order to `["path","km","review","battle","leaderboard","profile","about"]`)

**Interfaces:**
- Consumes `KmView` (Task 7).
- Produces:
  - `KmTable({ readers, cells, onCell?, compact? })`. Without `onCell` it's not tappable; it's reused for round results (Task 10) and DPD (Task 19 has its own row model).
  - `startPractice(body: KmPracticeBody)`: navigates to `/km/oefenen` with `state: { body }`.
  - The mode lives in localStorage key `wr.km.mode` (`"practice" | "test"`), read with `storageGet`.
- **Table rules** (spec §4):
  - cell text `correct` + `(answered)` in a smaller span, `"{total} vr."` when not practised, `–` when total is 0;
  - Totaal sums the row including untagged;
  - colour from `kmBand` → `BAND_COLOR`;
  - tappable cells are `<button>` elements with aria-label `"{subject}, {Activity}: {correct} goed van {answered} gemaakt; {total} vragen"`;
  - headers use `<th scope>`, with `ACTIVITY_SHORT` and codes below `sm`.
- **Right column** (layout A): Proef-KM (primary chunky, a hint with the distribution), a 2-column grid of reader buttons with counts, Zwakke punten (disabled when empty), Foute vragen opnieuw (disabled at 0), and the mode segmented toggle. Below: "x van y vragen geoefend, z laatst goed".
- **Header** (`km-header.tsx`): name, date, countdown, and the distribution line `"IN 40 · GI 20 · SO 20 · OP 20"` from `subjectCode` + `questions`. The tabs sit below it.
- **Legend** under the table: the five bands plus "niet geoefend".
- **Nav:** `isNavActive` treats `/km/*` as `km`.
- **Home card:** name, a countdown (`vandaag` / `nog N dagen` / `geweest`), the total chip coloured by `kmBand(sum correct, sum answered)`, "x van y geoefend", and an "Oefenen" button → `/km`. It renders nothing when `km === null`.
- **Without a KM**, `/km` shows an empty state: "Er is nog geen kennismeting ingesteld."

- [ ] **Step 1: Write the failing tests** (`renderToString` with i18n like `tests/world-map.test.tsx`):
  - a cell with `answered 5, correct 3` renders `3` and `(5)` and the background `rgb(69,148,211)`;
  - an unpractised cell renders `14 vr.`;
  - `total 0` renders `–` with no button;
  - Totaal includes untagged counts;
  - and the nav-items key order (above).
- [ ] **Step 2:** Run `bun test tests/km-table.test.tsx tests/nav-items.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the components, the page, the nav, the home card and the locales.
- [ ] **Step 4:** Run `bun run typecheck && bun test`. Expected: PASS.
- [ ] **Step 5: Screenshots** at 1440 and 390 px (light + dark) of `/km` and home with a seeded KM. Check: no page overflow at 360 px, and the dock with 6 items fits.
- [ ] **Step 6:** Commit `feat(km): KM page with practice table, nav item and home card`.

### Task 10: KM quiz and results

**Files:**
- Create: `src/pages/km-practice.tsx` (route `/km/oefenen`, inside `StudyShell`, outside `AppLayout` like the other study routes)
- Create: `src/components/km/km-question.tsx`, `src/components/km/km-results.tsx`, `src/lib/km-quiz.ts` (pure state reducer)
- Test: `tests/km-quiz.test.ts`

**Interfaces:**
- Consumes `POST /km/practice`, `POST /questions/:id/check`, `POST /km/practice/:id/finish`, `KmTable` and `FeedbackSheet`.
- Produces:
  - `kmQuizReducer(state, action)` with actions `start{questions, mode, perms}`, `choose{k}`, `checked{correct, correctIndex, explanation}`, `next`, `stop`;
  - the state holds `answers: { id, chosen: number /*stored index*/, correct: boolean }[]`;
  - `perms[i]` is a permutation of `[0,1,2,3]` made with `shuffle`. The display index `k` maps to the stored index `perms[i][k]`, which is the value sent as `answer` to check.
- **Question chrome:** a progress bar, "Vraag {i} van {n}", and the label "{subject} · {Activity} · {lessonCode}".
- **Practice mode:** `choose` → check → reveal (green/red) + `FeedbackSheet` ("Goed." or "Fout. Het juiste antwoord is {letter}.", explanation, `"{lessonCode} · reader p. {from}–{to}"`).
- **Test mode:** `choose` only marks; "Volgende" checks silently and advances.
- **Keys:** `1–4`/`a–d` choose, `Enter` next. They're ignored while typing.
- **"Stoppen en uitslag zien":** with ≥ 1 answer, it goes to results.
- **Results:**
  - `"{g} van {n} goed ({p}%)"`, the title and mode;
  - `KmTable` built from this round only;
  - buttons "Foute vragen van deze ronde oefenen" (`kind:"ids"`) and "Terug naar de tabel";
  - the wrong list with "Jij: … / Juist: …", the explanation and the source.
  - `finish` is called once on entering results, and the KM query is invalidated (`qk.km`, `qk.me`).

- [ ] **Step 1: Write the failing reducer tests:**
  - a permutation maps the display choice to the stored index;
  - test mode does not reveal before `next`;
  - `stop` with 0 answers yields `exit`, with ≥ 1 yields `results`;
  - wrong answers keep the chosen stored index for "Jij:".
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the reducer, page and components.
- [ ] **Step 4:** Run `bun test tests/km-quiz.test.ts && bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Manual check** (dev server): practise a cell in both modes, then confirm the table cell updates; keyboard only works; stop midway.
- [ ] **Step 6:** Commit `feat(km): practice quiz and results`.

### Task 11: Remove "Learn the whole reader", keep episodes

**Files:**
- Create: `server/routes/episodes.ts` (the student episode routes moved verbatim from `server/routes/reader-learn.ts:99-160`, mounted at `/api`), `server/lib/visibility.ts` (done in Task 7), `src/components/admin/episodes-card.tsx` (moved `EpisodesCard` from `reader-learn-tab.tsx:146`, rendered in the admin reader page)
- Delete: everything in the spec's removal list (the code map in spec §9 "Removed"):
  - `server/routes/reader-learn.ts`, `server/lib/reader-learn.ts`, `server/ai/concept-map.ts`, `shared/concept-map.ts`, `shared/reader-session.ts`;
  - `src/pages/reader-learn.tsx`, `src/pages/reader-session.tsx`, `src/components/reader-learn/*` except `episode-list.tsx` (moved to `src/components/km/episode-list.tsx`), `src/components/reader-session/*`;
  - `src/components/admin/concept-map-editor.tsx`, `src/components/admin/reader-learn-tab.tsx`;
  - `src/lib/reader-learn.ts` (move `EPISODE_DONE_SHARE`, `episodeDone`, `episodeResume` and `durationMinutes` to `src/lib/episodes.ts`), `src/lib/concept-layout.ts`, `src/lib/concept-edit.ts`, `src/lib/session-runner.ts`;
  - `sessionXpFactor`, `limits.sessions`, `input.patchReader.examDate`, `input.conceptMapPut`, the admin concept-map routes, the concept-map recovery, `findOpenReaderSession` and the reader-session fields on `QuizSession`;
  - the locale sections `readerLearn` / `admin.learn` (keep the episodes keys, moved to `km.listen.*` and `admin.episodes.*`);
  - the related tests.
- Modify:
  - `src/pages/reader-episode.tsx` → `src/pages/km-episode.tsx`, route `/km/luisteren/:readerId/:week`;
  - `src/App.tsx`: `reader/:id` → `<Navigate to="/km" />`, and `reader/:id/episode/:week` → a redirect to the new path (small component reading params);
  - `server/db/schema.ts`: drop `readerSessionDay`, `conceptMap`, `reader.examDate`. Generate migration `0011_*` (drops only).

**Interfaces:**
- Consumes Tasks 7–10.
- Produces `src/lib/episodes.ts` exports, with names unchanged from `src/lib/reader-learn.ts`.

- [ ] **Step 1:** Move the episode routes and the admin card, and run `bun test tests/episodes-api.test.ts`. Expected: PASS with the new import paths.
- [ ] **Step 2:** Delete the files, routes, types, locale sections and tests listed above. Generate the drop migration.
- [ ] **Step 3:** Run `bun run typecheck && bun test`. Expected: PASS. `grep -rn "readerLearn\|concept-map\|ReaderSession\|examDate" src server shared tests` finds only migrations and the episode locale keys.
- [ ] **Step 4:** Run `bun run build && bun run budget`. Expected: within budget.
- [ ] **Step 5:** Commit `refactor(km): remove learn-the-whole-reader; episodes keep their routes and admin card`.

---

## Phase 2: Flashcards and Luisteren

### Task 12: Flashcards tab

**Files:**
- Modify: `server/routes/learn.ts` (`POST /review` also writes `card_review.lastRating`)
- Modify: `server/routes/km.ts` (`GET /km/cards`)
- Create: `src/components/km/km-cards.tsx`
- Test: `tests/km-cards-api.test.ts`, `tests/km-cards.test.ts` (pure deck helper)

**Interfaces:**
- Produces `GET /km/cards?readerId=&filter=unknown` → `{ cards: { id, readerId, lessonCode, front, back, known: boolean }[] }`:
  - shuffled, max 200;
  - only KM readers visible to the user;
  - `known` = `lastRating >= 3`;
  - `filter=unknown` keeps `!known`.
- **Client:**
  - chips "Alle", one per reader (code) and "Nog niet gekend";
  - a big flip card (tap or Space);
  - "Nog niet" → `POST /review {rating:1}`, "Ken ik" → `{rating:3}`; ←/→ keys;
  - a counter "Kaart {i} van {n} · {x} van {y} gekend";
  - `deckNext(deck, index)` wraps around like KM5.

- [ ] **Step 1: Write the failing tests:**
  - lastRating is written on review;
  - a card rated 1 is unknown and one rated 3 is known;
  - the unknown filter;
  - an unpublished reader's cards never appear for students;
  - `deckNext` wraps.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): flashcards tab`.

### Task 13: Luisteren tab

**Files:**
- Modify: `server/lib/km.ts` (fill `KmView.episodes`)
- Create: `src/components/km/km-listen.tsx`
- Modify: `src/pages/km-episode.tsx` (the next-episode prompt on end)
- Test: extend `tests/km-api.test.ts`

**Interfaces:**
- Produces (types already declared in Task 7):
  - `KmView.episodes`: ready episodes only, in table reader order;
  - `KmView.resume`: the episode with the latest `episode_progress.updatedAt` that isn't `done`.
- **Client:**
  - a "Verder luisteren" card;
  - reader chips;
  - a section per reader with total minutes, the `EpisodeList` rows (from Task 11, linking to `/km/luisteren/:readerId/:week`) or "Nog geen audio voor dit vak".
  - The player shows "Volgende aflevering: Week {n} · {title}" with a play button when the audio ends and a next ready week exists.

- [ ] **Step 1: Write the failing test:** `KmView.episodes` lists only ready episodes of visible KM readers; `resume` picks the latest unfinished one.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `bun test && bun run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): luisteren tab with weekly episodes for all KM readers`.

---

## Phase 3: Exam summaries

### Task 14: Exam summary generation

**Files:**
- Create: `server/ai/exam-summary.ts`
- Modify: `server/routes/admin.ts` (`GET/POST /admin/readers/:id/summary`), `server/routes/km.ts` (`GET /readers/:id/exam-summary`), `server/lib/km.ts` (`KmView.summaries`), `server/ai/pipeline.ts` (recover `generating` → `error` on boot)
- Test: `tests/exam-summary.test.ts`

**Interfaces:**
- Produces:
  - `startExamSummary(readerId): boolean`;
  - `summaryStatus(readerId): Promise<{ status, error, generatedAt, stale: boolean } | null>`;
  - `summaryIsStale(row, lessons): boolean`, comparing `sourceSnapshot` to the ready lessons' `{ id, generatedAt }`;
  - `GET /readers/:id/exam-summary` → `{ markdown, generatedAt }`, or 404 when not ready or not visible.
- **Prompt:**
  - the spec §7 structure and length;
  - `readerWording` from `content-rules.ts`;
  - the reader's language;
  - input: lessons' title/code/week/summary/keyPoints/terms plus `getPageText` trimmed to 60k characters.
- **Output:** `Output.object({ schema: z.object({ markdown: z.string() }) })`.
- **Stub:** a short markdown with the three required headings.

- [ ] **Step 1: Write the failing tests** (`AI_STUB=1`):
  - generation stores ready markdown containing `## In het kort` and `## Verwarbaar`;
  - regenerating a lesson makes it `stale`;
  - students get 404 for an unpublished reader;
  - a second start while running returns false.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(km): exam summary per reader`.

### Task 15: Samenvatting tab and admin control

**Files:**
- Create: `src/components/km/km-summary.tsx`, `src/components/admin/exam-summary-card.tsx`
- Modify: `src/pages/admin/reader.tsx`, locales

**Interfaces:** Consumes Task 14.
- **Tab:** reader chips (current first). It renders `<Markdown>` in a `max-w-3xl` column, or "Nog geen samenvatting".
- **Admin card:** the status pill (reuse `status-pill.tsx`), generate/regenerate, the error, and "verouderd" when stale.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Run `bun run typecheck && bun test`. Expected: PASS.
- [ ] **Step 3: Manual check:** generate (stub), view the tab on 390 and 1440.
- [ ] **Step 4:** Commit `feat(km): samenvatting tab`.

---

## Phase 4: DPD import

### Task 16: Spike: record a real DPD session (gate)

**Files:**
- Create: `scripts/dpd/record.ts`, `tests/fixtures/dpd/session.json` (redacted), `docs/superpowers/specs/2026-12-06-dpd-protocol-notes.md`

This task needs **a fresh login link from Silke** (ask her when you reach this task; it's valid for 1 hour and single-use).

- [ ] **Step 1:** Write `scripts/dpd/record.ts <link>`. It performs spec §8 steps 1–4 with `fetch` + a Bun `WebSocket`, logs every hub frame (direction, base64) to a JSON file, and drives the semester change and the KM row clicks once the decoder from Task 17 can find their handler ids. Until then, it records the initial frames.
- [ ] **Step 2:** Run it with Silke's link and save the raw recording outside the repo (scratchpad).
- [ ] **Step 3:** Write the redacted fixture: `ap-auth`, tokens, circuit descriptors and the `id` query value replaced by `"REDACTED"`. Her scores stay.
- [ ] **Step 4: Write the protocol notes:**
  - the observed message types (`StartCircuit`, `JS.BeginInvokeJS`, `JS.RenderBatch`, `OnRenderCompleted`, `DispatchBrowserEvent`, `EndInvokeJSFromDotNet`);
  - the handshake;
  - the ack sequence;
  - the event-dispatch payload shape that worked.
- [ ] **Step 5: Gate.** If the circuit can't be started or events can't be dispatched without a browser, STOP and report to Silke with options 1 and 2 from the spec. Otherwise commit `chore(dpd): protocol recording and notes`.

### Task 17: DPD client library

**Files:**
- Create: `server/lib/dpd/link.ts`, `server/lib/dpd/login.ts`, `server/lib/dpd/msgpack-hub.ts`, `server/lib/dpd/render-batch.ts`, `server/lib/dpd/dom.ts`, `server/lib/dpd/parse.ts`, `server/lib/dpd/index.ts`
- Modify: `package.json` (`@msgpack/msgpack`)
- Test: `tests/dpd-link.test.ts`, `tests/dpd-parse.test.ts`, `tests/dpd-login.test.ts`

**Interfaces:**
- Produces:

```ts
export function normalizeDpdLink(input: string): string | null; // the magic-login URL (https://dpd.hbo-ict.org/auth/magic-login?token=…) or null
export async function requestDpdLink(email: string, fetchImpl?: typeof fetch): Promise<void>; // GET login page → POST {_handler:"LoginForm", __RequestVerificationToken, "Model.Email"}
// DpdKm is imported from shared/km.ts (Task 7)
export class DpdError extends Error { kind: "expired" | "unavailable" | "changed" }
export async function fetchDpdResults(link: string, deps?: { fetch?: typeof fetch; WebSocket?: typeof WebSocket; timeoutMs?: number }): Promise<DpdKm[]>; // always logs out; 30 s default
export function parseKmTable(dom: DomNode): DpdKm[]; // throws DpdError("changed") on any structural mismatch
```

- `normalizeDpdLink` trims whitespace and newlines, unwraps `*.safelinks.protection.outlook.com/?url=`, and accepts a bare JWT-looking token. Every other host gives null.
- The render-batch decoding follows ASP.NET Core's `RenderBatchReader` (updated components with edits, reference frames, disposed ids, the string table). `dom.ts` applies the edits to a minimal tree: `{ tag?, text?, attrs, handlers: Record<event, id>, children }`.

- [ ] **Step 1: Write the failing tests:**
  - **link:** the safelinks URL from this conversation's DPD exploration (with the token replaced by `abc.def.ghi`) normalises; whitespace and a newline are trimmed; `https://evil.example/auth/magic-login?token=x` gives null.
  - **login:** with a mocked fetch serving the login HTML (fixture `tests/fixtures/dpd/login.html` from the recorded page), the POST body contains `_handler=LoginForm`, the token and `Model.Email`.
  - **parse:** replaying `session.json` through `render-batch` + `dom` and `parseKmTable` yields 4 KMs, with KM4 subjects GI/SO/OP and KM4 GI Analyseren `{correct:6,total:9}`. A copy with the header "Analyseren" renamed throws `DpdError` kind `"changed"`. A cell text `"6 of 9"` throws `"changed"`. `"--"` gives `null`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. `fetchDpdResults` maps "no `ap-auth` cookie after the magic link" to `expired`, network or timeout to `unavailable`, and protocol or structure surprises to `changed`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(dpd): read KM results via DPD's Blazor protocol`.

### Task 18: DPD API, storage, limits, kill switch

**Files:**
- Modify: `server/routes/km.ts`, `server/lib/km.ts` (`KmView.dpd`, weak spots from DPD), `server/lib/input.ts`, `server/limits.ts`, `server/routes/feedback.ts` or its lib (a server-side `reportDpdChanged()` creating a feedback row)
- Test: `tests/dpd-api.test.ts` (mock `server/lib/dpd` through dependency injection: `km.ts` takes `dpd = { requestDpdLink, fetchDpdResults }` from a module-level object the test can replace)

**Interfaces:**
- Produces:
  - `POST /km/dpd/request {email}`: `@windesheim.nl` only (else 400); saves `user.dpdEmail`; limits of 3/hour per user and 3/hour per email (in-memory, using the existing limiter helper); 503 when `dpdImport` is off.
  - `POST /km/dpd/import {link}` → `{ fetchedAt, kms }`: 400 for a bad link; 410 `{error:"expired"}`; 502 `{error:"unavailable"}`; 503 `{error:"changed"}` plus `reportDpdChanged()`; 503 when switched off. On success it replaces `dpd_result` in one transaction.
  - `DELETE /km/dpd`: removes the rows and `dpdEmail`.
- **Weak spots from DPD:** the latest DPD KM with any total > 0. Subjects are mapped to KM readers through `dpdSubject` (case-insensitive, trimmed), then `weakCells(minTotal 2)`.
- No route, log line or error report contains the link, token, cookie or email. Test this by spying on `console.*` and the feedback insert.

- [ ] **Step 1: Write the failing tests:**
  - the status mapping for each `DpdError` kind;
  - nothing is stored on errors;
  - success replaces old rows;
  - `KmView.dpd` and `weak.source === "dpd"` after import;
  - the rate limit is hit on the 4th request;
  - a non-windesheim email gives 400;
  - the kill switch gives 503;
  - DELETE clears;
  - a spy shows no secret strings in console output or feedback rows;
  - no admin route returns `dpd_result` (grep test over `server/routes/admin*.ts` for `dpdResult` imports).
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(dpd): import endpoints with limits and kill switch`.

### Task 19: DPD UI (flow A) and Echte KM's view

**Files:**
- Create: `src/components/km/dpd-dialog.tsx`, `src/components/km/dpd-table.tsx`
- Modify: `src/components/km/practice-panel.tsx` (the "Koppel DPD" card, shown when `dpdImport`), `src/pages/km.tsx` (the "Oefenen | Echte kennismetingen" toggle when `dpd` exists), locales

**Interfaces:** Consumes Task 18 and `DpdKm`.
- **Dialog step 1:** an email `Input` prefilled (`dpdEmail`, or the account email when it ends in `@windesheim.nl`), the format hint, "Stuur inloglink".
- **Dialog step 2:** the instructions, a paste field, "Scores ophalen", "We gebruiken de link één keer en bewaren hem niet.", and the error copy per error kind.
- **Success:** close, switch the toggle, toast.
- **DpdTable:** rows "Kennismeting {n}" (en "Knowledge test {n}"; never "KM") with totals in `BAND_COLOR` via `kmBand`. Rows expand to subject rows ("↳ {subject}"), with `–` for null. Footer: "Opgehaald uit DPD · {date time} · Opnieuw ophalen · DPD-scores verwijderen" (confirm).

- [ ] **Step 1: Write a failing render test** for `DpdTable` with the fixture-parsed KM4: it renders `6`/`(9)` in `rgb(141,204,107)` for GI Analyseren (0.667), and a null cell renders `–`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `bun test && bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Manual check** with a mocked DPD (env `DPD_FAKE=1` makes `server/lib/dpd` return the fixture; dev only, never in production): the full flow, the toggle, delete.
- [ ] **Step 6:** Commit `feat(dpd): link DPD from the KM page`.

### Task 20: End-to-end pass and polish

**Files:**
- Create: `scripts/e2e/km-test.ts` (style of `scripts/e2e/quiz-test.ts`)
- Modify: `scripts/e2e/seed.ts` (seed a KM over the e2e reader with tagged questions)

- [ ] **Step 1:** Write the e2e. As admin: create a KM. As a student: `/km` shows the table; practise a cell in practice mode, then test mode; the table updates; the flashcards tab flips and rates; the summary tab shows; the luisteren tab lists the episodes; the home card shows the countdown.
- [ ] **Step 2:** Run `bun run test:e2e`. Expected: PASS.
- [ ] **Step 3: Screenshots** of `/km` (each tab), `/km/oefenen` (question + feedback card + results), home, and admin settings at 360, 390 and 1440 px, light and dark. Fix any overflow.
- [ ] **Step 4:** Run `bun run typecheck && bun test && bun run build && bun run budget`. Expected: all pass, within budget.
- [ ] **Step 5:** Commit `test(km): end-to-end KM flow`.
