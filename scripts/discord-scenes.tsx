/**
 * Renders every Discord scene with fixture data, for a look-over by eye: normal cases plus
 * the hard ones (a 300-character prompt, six 120-character options, true/false, a crowd of
 * 24, a reveal nobody answered, a name with emoji and CJK, empty lists).
 *
 *   bun scripts/discord-scenes.tsx /tmp/wr-scenes     # writes <name>.png, prints render times
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import {
  answerScene,
  bannerScene,
  cardScene,
  cardsDoneScene,
  kmScene,
  leaderboardScene,
  lessonScene,
  linkedScene,
  listenEndScene,
  lobbyScene,
  nowPlayingScene,
  podiumScene,
  profileScene,
  questionScene,
  quizResultScene,
  revealScene,
  type Person,
  type Scene,
} from "../server/discord/scenes";
import { shapesFor } from "../server/discord/shapes";

const out = process.argv[2];
if (!out) {
  console.error("usage: bun scripts/discord-scenes.tsx <output dir>");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

/** A stand-in for a fetched Discord avatar: a 128 px PNG. */
const photo = (a: string, b: string) =>
  `data:image/png;base64,${new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/><circle cx="64" cy="52" r="24" fill="#fff" opacity="0.85"/><rect x="28" y="84" width="72" height="44" rx="22" fill="#fff" opacity="0.85"/></svg>`,
  )
    .render()
    .asPng()
    .toString("base64")}`;

const silke: Person = { id: "1", name: "silke", avatar: photo("#FF5C8A", "#6B3CF6") };
const jesse: Person = { id: "2", name: "jesse", avatar: null };
const noor: Person = { id: "3", name: "Noor", avatar: photo("#19C59B", "#3E8BFF") };
const daan: Person = { id: "4", name: "Daan", avatar: null };
const mila: Person = { id: "5", name: "Mila", avatar: null };
/** About 30 characters, with emoji and CJK the fonts can't draw. */
const odd: Person = { id: "6", name: "Ŝtudent 学生 🎉🎉 van Westhuizen", avatar: null };
const crowd: Person[] = Array.from({ length: 24 }, (_, i) => ({
  id: `c${i}`,
  name: ["Femke", "Bram", "Sanne", "Thijs", "Lotte", "Ruben", "Iris", "Milan", "Julia", "Sem", "Eva", "Lars"][i % 12]! + (i >= 12 ? " B." : ""),
  avatar: i % 3 === 0 ? photo(["#FFC83D", "#FF8A1F", "#3E8BFF"][i % 3]!, "#241A4A") : null,
}));

const PROMPT = "Welke discipline hoort NIET bij bedrijfskunde volgens de reader?";
const OPTIONS = ["Psychologie", "Economie", "Astronomie", "Sociologie"];
const LONG_PROMPT = (
  "In de reader staat dat organisaties open systemen zijn die voortdurend informatie, middelen en energie uitwisselen met hun omgeving. " +
  "Welke van de volgende beweringen past het best bij die systeemtheorie, als je kijkt naar hoe een organisatie haar strategie aanpast aan veranderingen in de markt?"
).slice(0, 300);
const LONG_OPTIONS = ["Organisaties", "Mensen", "Processen", "Systemen", "Omgevingen", "Strategieën"].map((w) =>
  `${w} passen zich aan door informatie uit hun omgeving te verwerken en daar hun doelen, structuur en werkwijze op af te stemmen`.slice(0, 120),
);
const mc4 = shapesFor("mc", 4);
const mc6 = shapesFor("mc", 6);
const tf = shapesFor("tf", 2);

const cases: [string, () => Promise<Scene>][] = [
  // Questions
  ["question-battle", () => questionScene({ theme: "battle", chips: ["Vraag 3 / 10", "1.1A · Bedrijfskunde", "2× punten"], prompt: PROMPT, kind: "choice", options: OPTIONS, shapes: mc4 }, "nl")],
  ["question-true-false", () => questionScene({ theme: "battle", chips: ["Vraag 4 / 10", "1.1A · Bedrijfskunde"], prompt: "Een organisatie is volgens de reader een open systeem.", kind: "choice", options: ["Waar", "Niet waar"], shapes: tf }, "nl")],
  ["question-long-six", () => questionScene({ theme: "battle", chips: ["Vraag 10 / 10", "2.3 Procesmodellering en de systeemtheorie in de praktijk", "2× punten"], prompt: LONG_PROMPT, kind: "choice", options: LONG_OPTIONS, shapes: mc6 }, "nl")],
  ["question-daily", () => questionScene({ theme: "daily", title: "Vraag van de dag", chips: ["vr 12 dec", "1.1A · Bedrijfskunde"], prompt: PROMPT, kind: "choice", options: OPTIONS, shapes: mc4 }, "nl")],
  ["question-checkpoint", () => questionScene({ theme: "checkpoint", title: "Checkpoint", chips: ["Deel 2 van 7"], prompt: "Wat bestudeert de astronomie?", kind: "choice", options: ["Sterren en planeten", "Het menselijk gedrag", "Markten"], shapes: shapesFor("mc", 3) }, "nl")],
  ["question-fill", () => questionScene({ theme: "quiz", chips: ["Vraag 2 / 5", "1.1A · Bedrijfskunde"], prompt: "Hoe heet de wetenschap die hemellichamen bestudeert?", kind: "fill" }, "nl")],
  ["question-order", () => questionScene({ theme: "quiz", chips: ["Question 3 / 5", "2.3 Process modelling"], prompt: "Put the steps of the plan-do-check-act cycle in order.", kind: "order", items: ["Check", "Plan", "Act", "Do"] }, "en")],
  ["question-order-long", () => questionScene({ theme: "quiz", chips: ["Vraag 3 / 5"], prompt: LONG_PROMPT, kind: "order", items: LONG_OPTIONS }, "nl")],
  // Reveals
  ["reveal-battle", () => revealScene({ theme: "battle", chips: ["Vraag 3 / 10", "1.1A · Bedrijfskunde"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], picks: [[daan], [], [silke, jesse, noor], [mila]], summary: "3 van 5 goed" }, "nl")],
  ["reveal-crowd", () => revealScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], picks: [crowd.slice(0, 3), crowd.slice(3, 4), crowd.slice(4, 21), [odd, ...crowd.slice(21)]], summary: "17 van 25 goed" }, "nl")],
  ["reveal-nobody", () => revealScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], picks: [[], [], [], []], summary: "0 van 0 goed" }, "nl")],
  ["reveal-daily", () => revealScene({ theme: "daily", title: "Vraag van de dag", chips: ["vr 12 dec"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], percents: [13, 4, 67, 17], summary: "8 van 12 goed" }, "nl")],
  ["reveal-daily-nobody", () => revealScene({ theme: "daily", title: "Question of the day", chips: ["Fri 12 Dec"], prompt: "The reader calls an organisation an open system.", options: ["True", "False"], shapes: tf, correct: [0], percents: [0, 0], summary: "0 of 0 correct" }, "en")],
  ["reveal-quiz-wrong", () => revealScene({ theme: "quiz", chips: ["Vraag 2 / 5", "1.1A · Bedrijfskunde"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], mine: 0, summary: "Helaas" }, "nl")],
  ["reveal-quiz-right", () => revealScene({ theme: "quiz", chips: ["Vraag 2 / 5"], prompt: PROMPT, options: OPTIONS, shapes: mc4, correct: [2], mine: 2, summary: "Goed!" }, "nl")],
  ["reveal-checkpoint-tf", () => revealScene({ theme: "checkpoint", title: "Checkpoint", chips: ["Deel 2 van 7"], prompt: "Een organisatie is volgens de reader een open systeem.", options: ["Waar", "Niet waar"], shapes: tf, correct: [0], picks: [[silke, noor], [jesse]], summary: "2 van 3 goed" }, "nl")],
  ["reveal-long-six", () => revealScene({ theme: "battle", chips: ["Vraag 10 / 10", "2.3 Procesmodellering"], prompt: LONG_PROMPT, options: LONG_OPTIONS, shapes: mc6, correct: [3], picks: [[odd], crowd.slice(0, 9), [], crowd.slice(9, 15), [], crowd.slice(15)], summary: "6 van 25 goed" }, "nl")],
  // Typed answers
  ["answer-wrong", () => answerScene({ theme: "quiz", chips: ["Vraag 2 / 5", "1.1A · Bedrijfskunde"], prompt: "Hoe heet de wetenschap die hemellichamen bestudeert?", yours: "Astrologie", right: "Astronomie", correct: false }, "nl")],
  ["answer-right", () => answerScene({ theme: "quiz", chips: ["Question 3 / 5"], prompt: "Put the steps of the cycle in order.", yours: "Plan · Do · Check · Act", right: "Plan · Do · Check · Act", correct: true }, "en")],
  ["answer-long", () => answerScene({ theme: "checkpoint", chips: ["Checkpoint"], prompt: LONG_PROMPT, yours: LONG_OPTIONS[0]!, right: LONG_OPTIONS[3]!, correct: false }, "nl")],
  // Battle lobby and podium
  ["lobby-few", () => lobbyScene({ title: "1.1A Bedrijfskunde", chips: ["10 vragen", "30 s", "gemengd"], players: [silke, jesse, noor], hostId: "1", code: "482913", site: "readers.windesheim.nl", ready: false }, "nl")],
  ["lobby-eight", () => lobbyScene({ title: "Alles door elkaar", chips: ["15 vragen", "20 s", "moeilijk"], players: [silke, jesse, noor, daan, mila, ...crowd.slice(0, 3)], hostId: "2", code: "482913", site: "readers.windesheim.nl", ready: false }, "nl")],
  ["lobby-crowd", () => lobbyScene({ title: "Organisatie en management: alle lessen van week 1 tot en met week 7", chips: ["20 vragen", "60 s", "makkelijk", "2× punten bij de laatste vraag"], players: [odd, ...crowd], hostId: "6", code: "482913", site: "readers.windesheim.nl/battle", ready: false }, "nl")],
  ["lobby-empty", () => lobbyScene({ title: "1.1A Bedrijfskunde", chips: [], players: [], hostId: "", code: "482913", site: "readers.windesheim.nl", ready: false }, "en")],
  ["lobby-ready", () => lobbyScene({ title: "1.1A Bedrijfskunde", chips: ["10 vragen", "30 s"], players: [silke, jesse, noor, daan, odd], hostId: "1", code: "482913", site: "readers.windesheim.nl", ready: true }, "nl")],
  ["podium", () => podiumScene({ title: "1.1A Bedrijfskunde", top: [{ person: silke, points: 2450 }, { person: jesse, points: 2100 }, { person: noor, points: 1980 }], players: 5 }, "nl")],
  ["podium-one", () => podiumScene({ title: "1.1A Business studies", top: [{ person: odd, points: 950 }], players: 1 }, "en")],
  ["podium-empty", () => podiumScene({ title: "1.1A Bedrijfskunde", top: [], players: 0 }, "nl")],
  ["podium-long", () => podiumScene({ title: LONG_PROMPT, top: crowd.slice(0, 3).map((p, i) => ({ person: { ...p, name: `${p.name} Maximiliaan van der Westhuizen` }, points: 123456 - i * 1000 })), players: 24 }, "nl")],
  // Quiz and flashcards
  ["quiz-result", () => quizResultScene({ lesson: "1.1A Bedrijfskunde", score: 4, total: 5, xp: 40, dots: [true, true, false, true, true] }, "nl")],
  ["quiz-result-perfect", () => quizResultScene({ lesson: "2.3 Procesmodellering en de systeemtheorie in de praktijk van alledag", score: 10, total: 10, xp: 120, dots: Array(10).fill(true) }, "nl")],
  ["quiz-result-empty", () => quizResultScene({ lesson: "1.1A", score: 0, total: 0, xp: null, dots: [] }, "en")],
  ["card-front", () => cardScene({ side: "front", chips: ["1.1A · Bedrijfskunde", "Kaart 3 / 10"], front: "Stakeholder", isNew: true }, "nl")],
  ["card-back", () => cardScene({ side: "back", chips: ["1.1A · Bedrijfskunde", "Kaart 3 / 10"], front: "Stakeholder", back: "Een persoon of groep met een belang bij de organisatie." }, "nl")],
  ["card-long", () => cardScene({ side: "front", chips: ["2.3 Procesmodellering en de systeemtheorie", "Kaart 10 / 10"], front: LONG_PROMPT, isNew: true }, "nl")],
  ["card-back-long", () => cardScene({ side: "back", chips: ["Je fouten"], front: LONG_PROMPT, back: `${LONG_OPTIONS[3]} ${LONG_PROMPT}` }, "nl")],
  ["cards-done", () => cardsDoneScene({ title: "Klaar met herhalen!", reviewed: 12, xp: 30 }, "nl")],
  ["cards-done-guest", () => cardsDoneScene({ title: "Done reviewing your mistakes!", reviewed: 1, xp: null }, "en")],
  // Listening
  ["listen-playing", () => nowPlayingScene({ cover: "1.1", title: "Introductie gebruikersinteractie", part: 2, parts: 7, listeners: [silke, jesse, noor, daan], paused: false, checkpoint: false }, "nl")],
  ["listen-paused", () => nowPlayingScene({ cover: "Week 3", title: "Organisatie en management", part: 5, parts: 7, listeners: [silke], paused: true, checkpoint: false }, "nl")],
  ["listen-checkpoint", () => nowPlayingScene({ cover: "2.3", title: "Procesmodellering", part: 3, parts: 12, listeners: crowd.slice(0, 9), paused: false, checkpoint: true }, "en")],
  ["listen-long", () => nowPlayingScene({ cover: "Week 12", title: LONG_PROMPT, part: 23, parts: 40, listeners: [odd, ...crowd], paused: false, checkpoint: false }, "nl")],
  ["listen-alone", () => nowPlayingScene({ cover: "10.12B", title: "Les", part: 1, parts: 1, listeners: [], paused: false, checkpoint: false }, "nl")],
  ["listen-end", () => listenEndScene({ cover: "1.1", title: "Introductie gebruikersinteractie", parts: 7 }, "nl")],
  // Profile and leaderboard
  ["profile", () => profileScene({ person: jesse, level: 3, levelName: "Stagiair", progress: 0.58, weekRank: 4, xp: 293, streak: 2, weekXp: 110, badges: 7 }, "nl")],
  ["profile-odd", () => profileScene({ person: { ...odd, avatar: silke.avatar }, level: 42, levelName: "Senior adviseur bedrijfskunde en organisatie", progress: 0.97, weekRank: 1234, xp: 1234567, streak: 365, weekXp: 99999, badges: 120 }, "en")],
  ["profile-new", () => profileScene({ person: mila, level: 1, levelName: "Starter", progress: 0, weekRank: null, xp: 0, streak: 0, weekXp: 0, badges: 0 }, "nl")],
  ["leaderboard", () => leaderboardScene({ range: "8 – 14 dec", rows: [silke, jesse, noor, daan, mila, odd, ...crowd.slice(0, 4)].map((person, i) => ({ rank: i + 1, person, xp: 1840 - i * 170 })) }, "nl")],
  ["leaderboard-two", () => leaderboardScene({ range: "8 – 14 Dec", rows: [{ rank: 1, person: silke, xp: 340 }, { rank: 2, person: odd, xp: 12 }] }, "en")],
  ["leaderboard-empty", () => leaderboardScene({ range: "8 – 14 dec", rows: [] }, "nl")],
  // Lesson, kennismeting, linking
  ["lesson", () => lessonScene({ code: "1.1A", title: "Bedrijfskunde", reader: "Organisatie en management", week: 1, terms: 12, audio: true }, "nl")],
  ["lesson-long", () => lessonScene({ code: "10.12B", title: LONG_PROMPT, reader: LONG_OPTIONS[0]!, week: null, terms: 0, audio: false }, "en")],
  ["km", () => kmScene({ name: "Kennismeting 1", date: "vr 19 dec", daysLeft: 12, readers: [{ title: "Organisatie en management", questions: 24, score: 72 }, { title: "Bedrijfskunde", questions: 18, score: 45 }, { title: "Procesmodellering", questions: 30, score: 88 }] }, "nl")],
  ["km-many", () => kmScene({ name: "Kennismeting 2: alle readers van het eerste semester samen", date: "Fri 30 Jan", daysLeft: 1, readers: LONG_OPTIONS.concat(["Extra reader"]).map((title, i) => ({ title, questions: 10 + i, score: i % 2 ? null : 100 - i * 20 })) }, "en")],
  ["km-today", () => kmScene({ name: "Kennismeting 1", date: "vr 19 dec", daysLeft: 0, readers: [{ title: "Organisatie", questions: 24, score: null }] }, "nl")],
  ["km-empty", () => kmScene({ name: "Kennismeting 1", date: "vr 19 dec", daysLeft: null, readers: [] }, "nl")],
  ["linked", () => linkedScene({ person: silke, site: "Windesheim Readers" }, "nl")],
  ["linked-odd", () => linkedScene({ person: odd, site: "Windesheim Readers" }, "en")],
  // The bot banner: Discord's size, its @2x, and the /help picture
  ["banner-680x240", () => bannerScene({ width: 680, height: 240 }, "nl")],
  ["banner-1360x480", () => bannerScene({ width: 1360, height: 480 }, "nl")],
  ["banner-1200x424", () => bannerScene({ width: 1200, height: 424 }, "nl")],
  ["banner-en-1360x480", () => bannerScene({ width: 1360, height: 480 }, "en")],
];

for (const [name, render] of cases) {
  const t = performance.now();
  const scene = await render();
  const ms = performance.now() - t;
  await Bun.write(join(out, `${name}.png`), scene.png);
  const size = `${scene.png.readUInt32BE(16)}×${scene.png.readUInt32BE(20)}`;
  console.log(`${name.padEnd(24)} ${ms.toFixed(0).padStart(5)} ms  ${size.padEnd(10)} alt ${scene.alt.length}`);
}
