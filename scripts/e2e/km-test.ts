// Kennismeting end to end over the API: admin set-up and summary, a student's practice rounds, the
// section order of a proef, flashcards, summary, listen tab, home countdown and the DPD import.
// Needs the seed (two readers with tagged mc-4 questions and one upcoming kennismeting), AI_STUB=1 and DPD_FAKE=1.
const PORT = process.env.E2E_PORT ?? "3200";
const LOG = process.env.E2E_LOG ?? "/tmp/wr-e2e/srv.log";
const base = `http://localhost:${PORT}/api`;
const H = { "content-type": "application/json", origin: "http://localhost:5173" };
function ok(cond: unknown, msg: string) {
  if (!cond) { console.error("FAIL:", msg); process.exit(1); }
  console.log("ok:", msg);
}
async function login(email: string) {
  await fetch(base + "/auth/sign-in/magic-link", { method: "POST", headers: H, body: JSON.stringify({ email, callbackURL: "/" }) });
  await Bun.sleep(300);
  const log = await Bun.file(LOG).text();
  const link = [...log.matchAll(new RegExp(`\\[magic-link\\] ${email.replace(/[.+]/g, "\\$&")}\\n\\s+(\\S+)`, "g"))].pop()![1]!.replace("5173", PORT);
  const r = await fetch(link, { redirect: "manual" });
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const j = async (cookie: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { ...H, cookie }, body: body ? JSON.stringify(body) : undefined });
  return [r.status, await r.json()] as [number, any];
};
const admin = await login("admin@windesheim.nl");
const student = await login("km.student@student.windesheim.nl");
const A = "km-e2e-a";
const B = "km-e2e-b";

// ---- admin: the seeded kennismeting, a new one, the summary ----
{
  const [st, list] = await j(admin, "GET", "/admin/kennismetingen");
  const km = list.kms.find((k: any) => k.id === "km-e2e-4");
  ok(st === 200 && km?.active && km.readers.length === 2, "admin lists the seeded kennismeting (active, two readers)");
  const date = Date.now() + 40 * 864e5;
  const [cs, created] = await j(admin, "POST", "/admin/kennismetingen", {
    name: "Kennismeting 5", date, dpdNumber: 5,
    readers: [{ readerId: A, questions: 40, dpdSubject: "Organisatieprocessen" }, { readerId: B, questions: 20, dpdSubject: "Informatiemanagement" }],
  });
  ok(cs === 201 && created.id, "admin creates a kennismeting");
  const again = (await j(admin, "GET", "/admin/kennismetingen"))[1].kms.find((k: any) => k.id === created.id);
  const amsterdamMidnight = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(again.date);
  ok(amsterdamMidnight === "00:00" && !again.active, "the new date is stored at Amsterdam midnight and the earlier kennismeting stays active");
  ok((await j(admin, "DELETE", `/admin/kennismetingen/${created.id}`))[0] === 200, "admin deletes it again");
  ok((await j(student, "GET", "/admin/kennismetingen"))[0] === 403, "students cannot manage kennismetingen");

  const [gs] = await j(admin, "POST", `/admin/readers/${A}/summary`);
  ok(gs === 202, "admin starts the exam summary (AI_STUB)");
  let status: any;
  for (let i = 0; i < 40; i++) {
    status = (await j(admin, "GET", `/admin/readers/${A}/summary`))[1];
    if (status?.status !== "generating") break;
    await Bun.sleep(150);
  }
  ok(status?.status === "ready", "the summary is ready");
}

// ---- student: the table ----
const view = async () => (await j(student, "GET", "/km"))[1];
let v = await view();
ok(v.km?.name === "Kennismeting 4" && v.km.daysTo === 3, "/km: active kennismeting, 3 days to go (home card countdown)");
ok(v.readers.length === 2 && v.totalQuestions === 20 && v.practised === 0, "/km: two readers, 20 questions, nothing practised");
const cell = (readerId: string, activity: string) => v.cells.find((c: any) => c.readerId === readerId && c.activity === activity);
ok(cell(A, "analyseren")?.total === 2 && cell(A, "analyseren").answered === 0, "table cell A / analyseren: 2 questions, 0 answered");
ok(v.summaries.includes(A), "/km: the summary tab has a summary for reader A");

// ---- practise a cell: answer, feedback, stop ----
{
  const [st, round] = await j(student, "POST", "/km/practice", { kind: "cell", readerId: A, activity: "analyseren" });
  ok(st === 200 && round.questions.length === 2 && round.questions.every((q: any) => q.options.length === 4 && q.activity === "analyseren"), "cell round: its two mc-4 questions");
  const q = round.questions[0];
  const [, fb] = await j(student, "POST", `/questions/${q.id}/check`, { sessionId: round.sessionId, answer: 1 });
  ok(fb.correct === false && fb.correctAnswer === 0 && fb.explanation, "feedback: wrong answer, the right option and the explanation");
  await j(student, "POST", `/questions/${q.id}/check`, { sessionId: round.sessionId, answer: 0 }); // a re-check does not count
  const [, fin] = await j(student, "POST", `/km/practice/${round.sessionId}/finish`);
  ok(fin.answered === 1 && fin.correct === 0 && fin.xp === 0, "stop early: only the first check of the one answered question counts");
  v = await view();
  ok(cell(A, "analyseren").answered === 1 && cell(A, "analyseren").correct === 0 && v.wrong === 1, "table: the cell shows 1 answered, 0 correct; one wrong question");
}

// ---- a second round: the cell's count goes up and XP is awarded ----
{
  const [, round] = await j(student, "POST", "/km/practice", { kind: "cell", readerId: A, activity: "analyseren" });
  for (const q of round.questions) await j(student, "POST", `/questions/${q.id}/check`, { sessionId: round.sessionId, answer: 0 });
  const [, fin] = await j(student, "POST", `/km/practice/${round.sessionId}/finish`);
  ok(fin.answered === 2 && fin.correct === 2 && fin.xp === 20, "second round: 2/2 correct, 20 xp");
  v = await view();
  ok(cell(A, "analyseren").answered === 2 && cell(A, "analyseren").correct === 2, "table: the cell now shows 2 of 2");
  ok((await j(student, "POST", `/km/practice/${round.sessionId}/finish`))[0] === 400, "a finished round cannot be finished twice");
}

// ---- the proef goes by section ----
{
  const [, round] = await j(student, "POST", "/km/practice", { kind: "proef" });
  const ids: string[] = round.questions.map((q: any) => q.readerId);
  ok(round.title === "Proef kennismeting" && ids.length === 20, "proef: 20 questions titled 'Proef kennismeting'");
  ok(ids.slice(0, 10).every((r) => r === A) && ids.slice(10).every((r) => r === B), "proef: all of section 1 (reader A), then all of section 2 (reader B)");
  ok(new Set(round.questions.map((q: any) => q.id)).size === 20, "proef: no question twice");
  await j(student, "POST", `/km/practice/${round.sessionId}/finish`);
}
ok((await j(student, "POST", "/km/practice", { kind: "ids", ids: ["nope"] }))[0] === 400, "practice: ids outside the kennismeting are refused");

// ---- flashcards ----
{
  const [, { cards }] = await j(student, "GET", "/km/cards");
  ok(cards.length === 2 && cards.every((c: any) => !c.known), "flashcards: two cards, none known yet");
  const card = cards[0];
  ok((await j(student, "POST", "/review", { flashcardId: card.id, rating: 3 }))[0] === 200, "flashcards: rate 'Ken ik' (good)");
  const [, unknown] = await j(student, "GET", "/km/cards?filter=unknown");
  ok(unknown.cards.length === 1 && unknown.cards[0].id !== card.id, "flashcards: the rated card leaves the 'unknown' filter");
}

// ---- summary and listen tab ----
{
  const [st, s] = await j(student, "GET", `/readers/${A}/exam-summary`);
  ok(st === 200 && s.markdown.includes("#"), "summary tab: markdown served to the student");
  ok((await j(student, "GET", `/readers/${B}/exam-summary`))[0] === 404, "summary tab: a reader without a summary is a 404");
  ok(v.episodes.every((e: any) => e.episodes.length === 0), "listen tab: no episodes in e2e (the empty state shows)");
}

// ---- DPD (DPD_FAKE) ----
{
  const link = "https://dpd.hbo-ict.org/auth/magic-login?token=";
  ok((await j(student, "POST", "/km/dpd/request", { email: "Student.Een@windesheim.nl" }))[0] === 200, "dpd: request a link");
  ok((await j(student, "POST", "/km/dpd/import", { link: link + "expired" }))[0] === 410, "dpd: an expired link is a 410");
  ok((await j(student, "POST", "/km/dpd/import", { link: "hallo" }))[0] === 400, "dpd: a non-link is a 400");
  const [st, imp] = await j(student, "POST", "/km/dpd/import", { link: link + "abc.def.ghi" });
  ok(st === 200 && imp.kms.length > 0, "dpd: a valid link imports the scores");
  v = await view();
  ok(v.dpd?.kms.length === imp.kms.length && v.dpdEmail === "student.een@windesheim.nl", "dpd: /km serves the imported table (the 'Echte kennismetingen' toggle)");
  const dump = await Bun.file(LOG).text();
  ok(!dump.includes("abc.def.ghi"), "dpd: the pasted token is not in the server log");
  ok((await j(student, "DELETE", "/km/dpd"))[0] === 200, "dpd: delete");
  v = await view();
  ok(v.dpd === null && v.dpdEmail === null, "dpd: scores and address are gone");
}
process.exit(0);
