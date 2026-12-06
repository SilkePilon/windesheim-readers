import { Database } from "bun:sqlite";
const db = new Database(process.argv[2]);
let reader = db.query("select id from reader limit 1").get() as { id: string } | null;
if (!reader) {
  db.run("insert into reader (id, title, file_name, page_count, status, created_at) values ('e2e-reader', 'E2E Reader', 'e2e.pdf', 40, 'ready', ?)", [Date.now()]);
  reader = { id: "e2e-reader" };
}
db.run("update reader set status='ready', error=null, published=1, course='Organisatieprocessen BC1' where id=?", [reader.id]);
db.run("delete from lesson where reader_id=?", [reader.id]);
const id = () => Math.random().toString(36).slice(2, 12);
const lessons = [
  ["1.1A", "Bedrijfskunde en organiseren", 1, 4, 8],
  ["1.1B", "Organisatiestructuren", 1, 8, 13],
  ["1.2A", "Informatievoorziening", 1, 14, 15],
  ["1.4A", "Processen en procesmanagement", 1, 21, 27],
  ["2.1A", "Processen op hoofdlijnen modelleren", 2, 35, 38],
];
lessons.forEach(([code, title, week, s, e], i) => {
  const lid = id();
  db.run(
    "insert into lesson (id, reader_id, code, title, week, position, start_page, end_page, status, summary, key_points, generated_at) values (?,?,?,?,?,?,?,?, 'ready', ?, ?, ?)",
    [lid, reader.id, code, title, week, i, s, e,
     `## ${title}\n\nBedrijfskunde is een **multidisciplinaire aanpak** voor het begrijpen en beheren van organisaties.\n\n- **Effectiviteit**: de juiste dingen doen\n- **Efficiëntie**: de dingen goed doen\n\n### Organisatiestructuur\nEen organisatie verdeelt taken en bevoegdheden, wat leidt tot een *hiërarchische structuur*.`,
     JSON.stringify(["Bedrijfskunde is multidisciplinair", "Effectiviteit ≠ efficiëntie", "Doelen leiden tot taakverdeling"]), Date.now()]);
  const terms = [["Bedrijfskunde", "Multidisciplinaire aanpak voor het begrijpen en beheren van organisaties."], ["Effectiviteit", "De mate waarin doelen worden bereikt."], ["Efficiëntie", "De verhouding tussen middelen en resultaat."], ["Strategisch management", "Formuleren en implementeren van langetermijnplannen."]];
  for (const [t, d] of terms) db.run("insert into term values (?,?,?,?)", [id(), lid, t, d]);
  for (const [t, d] of terms) db.run("insert into flashcard values (?,?,?,?)", [id(), lid, `Wat is ${t.toLowerCase()}?`, d]);
  const qs: [string, string, object, number][] = [
    ["mc", "Wat is het verschil tussen effectiviteit en efficiëntie?", { type: "mc", options: ["Effectiviteit = de juiste dingen doen, efficiëntie = de dingen goed doen", "Ze betekenen hetzelfde", "Efficiëntie gaat over doelen, effectiviteit over kosten", "Effectiviteit gaat alleen over winst"], answer: 0, explanation: "Effectiviteit gaat over doelbereik, efficiëntie over de inzet van middelen." }, 1],
    ["mc", "Welke discipline hoort NIET bij bedrijfskunde volgens de reader?", { type: "mc", options: ["Psychologie", "Economie", "Astronomie", "Sociologie"], answer: 2, explanation: "Bedrijfskunde gebruikt economie, psychologie, sociologie, statistiek en technologie." }, 2],
    ["tf", "Een tennisvereniging is ook een organisatie.", { type: "tf", answer: true, explanation: "Een organisatie is een groep mensen met een gezamenlijk doel." }, 1],
    ["tf", "HRM gaat over het beheer van financiële middelen.", { type: "tf", answer: false, explanation: "Dat is financieel management; HRM gaat over personeelszaken." }, 1],
    ["fill", "Bij ___ management worden langetermijnplannen geformuleerd en geïmplementeerd.", { type: "fill", answers: ["strategisch"], explanation: "Strategisch management richt zich op de lange termijn." }, 2],
    ["order", "Zet de stappen bij het opzetten van een organisatie in volgorde.", { type: "order", items: ["Doel definiëren", "Taken identificeren", "Taken en bevoegdheden toewijzen", "Hiërarchische structuur ontstaat"], explanation: "Doelen → taken → toewijzing → structuur." }, 3],
    ["open", "Leg uit waarom bedrijfskunde multidisciplinair is.", { type: "open", modelAnswer: "Omdat het concepten uit economie, psychologie, sociologie, statistiek en technologie combineert.", rubric: ["Noemt meerdere disciplines", "Legt verband met organisaties"] }, 2],
  ];
  for (const [type, prompt, data, d] of qs) db.run("insert into question (id, lesson_id, type, prompt, data, difficulty) values (?,?,?,?,?,?)", [id(), lid, type, prompt, JSON.stringify(data), d]);
});
console.log("seeded", reader.id);

// ---- Kennismeting: two published readers (older than the e2e reader, so /readers[0] stays) with tagged mc-4 questions ----
import { startOfDay } from "../../server/lib/time";
import { ACTIVITIES } from "../../shared/km";
db.run("delete from kennismeting");
db.run("delete from reader where id like 'km-e2e-%'");
const kmReaders = [
  ["km-e2e-a", "Organisatieprocessen BC1", "Organisatieprocessen", 1],
  ["km-e2e-b", "Informatiemanagement BC1", "Informatiemanagement", 2],
] as const;
for (const [rid, course, title, createdAt] of kmReaders) {
  db.run("insert into reader (id, title, file_name, page_count, status, published, course, created_at) values (?,?,?,?, 'ready', 1, ?, ?)", [rid, title, `${rid}.pdf`, 20, course, createdAt]);
  const lid = `${rid}-l1`;
  db.run("insert into lesson (id, reader_id, code, title, week, position, start_page, end_page, status, summary, key_points, generated_at) values (?,?,?,?,1,0,1,10,'ready',?,?,?)",
    [lid, rid, "1.1A", `${title} basis`, `## ${title}\n\nSamenvatting van de les.`, "[]", Date.now()]);
  // 10 tagged mc-4 questions: two per activity.
  for (let i = 0; i < 10; i++) {
    const data = { type: "mc", options: ["Juiste optie", "Fout A", "Fout B", "Fout C"], answer: 0, explanation: "Optie A is juist." };
    db.run("insert into question (id, lesson_id, type, prompt, data, difficulty, activity) values (?,?,?,?,?,2,?)",
      [`${rid}-q${i}`, lid, "mc", `${title}: vraag ${i + 1}?`, JSON.stringify(data), ACTIVITIES[i % 5]]);
  }
  db.run("insert into flashcard values (?,?,?,?)", [`${rid}-f1`, lid, `Kernvraag ${title}?`, "Kernantwoord"]);
}
const kmId = "km-e2e-4";
db.run("insert into kennismeting (id, name, date, dpd_number, created_at) values (?,?,?,?,?)", [kmId, "Kennismeting 4", startOfDay(new Date(Date.now() + 3 * 864e5)).getTime(), 4, Date.now()]);
// One reader has the highest question count (the API insists on it); each has only 10 questions, so a proef takes them all.
kmReaders.forEach(([rid, , title], position) =>
  db.run("insert into kennismeting_reader (km_id, reader_id, questions, position, dpd_subject) values (?,?,?,?,?)", [kmId, rid, position === 0 ? 40 : 20, position, title]));
console.log("seeded kennismeting", kmId);
