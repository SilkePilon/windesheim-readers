import { afterAll, describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";

runMigrations();
const { startQuiz, onQuizButton, onQuizModal } = await import("../server/discord/handlers/quiz");
const { startCards, onCardsButton } = await import("../server/discord/handlers/flashcards");
const { onReviewButton, onMistakeCards } = await import("../server/discord/handlers/review");
const { battleReviews, reviews } = await import("../server/discord/review");
const { copy } = await import("../server/discord/i18n");
const { setCommandIds } = await import("../server/discord/ui");

const L = "dq-lesson";
const LONG = "Een heel lange vraag over bedrijfskunde en organisatie die steeds maar doorgaat. ".repeat(4).slice(0, 300);
db.insert(schema.reader).values({ id: "dq-reader", title: "DQ Reader", fileName: "dq.pdf", status: "ready", published: true }).run();
db.insert(schema.lesson).values({ id: L, readerId: "dq-reader", code: "9.9Q", title: "Quizles", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
for (let i = 0; i < 3; i++)
  db.insert(schema.question)
    .values({ id: `dq-q${i}`, lessonId: L, type: "mc", prompt: i === 0 ? LONG : `Vraag ${i}`, difficulty: i, data: { type: "mc", options: ["Eerste", "Tweede", i === 0 ? "x".repeat(120) : "Derde", "Vierde"], answer: 1, explanation: i === 0 ? "Uitleg. ".repeat(120) : "Omdat het zo is." } })
    .run();
db.insert(schema.flashcard).values({ id: "dq-f1", lessonId: L, front: "Voorkant", back: "Achterkant" }).run();
db.insert(schema.flashcard).values({ id: "dq-f2", lessonId: L, front: "Voor 2", back: "Achter 2" }).run();
// The database is shared with the test files that run later: leave nothing behind.
afterAll(() => {
  db.delete(schema.reader).where(eq(schema.reader.id, "dq-reader")).run(); // its lessons, questions and cards go with it
  db.delete(schema.user).where(inArray(schema.user.id, ["dq-user", "dq-user2"])).run();
});

/** Every payload the bot sent, for the limits test. */
const sent: unknown[] = [];

function fake(customId = "") {
  const calls: { method: string; body: any }[] = [];
  const rec = (method: string) => async (body?: unknown) => {
    calls.push({ method, body });
    if (body) sent.push(body);
    return {};
  };
  const i = {
    customId,
    deferred: false,
    replied: false,
    update: rec("update"),
    reply: rec("reply"),
    editReply: rec("editReply"),
    followUp: rec("followUp"),
    deferUpdate: rec("deferUpdate"),
    deferReply: rec("deferReply"),
    showModal: rec("showModal"),
    isModalSubmit: () => false,
    isFromMessage: () => false,
  };
  return { i: i as never, calls, last: () => calls.filter((c) => c.body).at(-1)!.body };
}

const ctxFor = (discordId: string, userId: string | null = null, name = "Tester") => ({
  me: { discordId, userId, name, isAdmin: false, locale: null, participant: { id: userId ?? `discord:${discordId}`, name, guest: !userId } },
  loc: "nl" as const,
  c: copy("nl"),
  guildId: null,
  guildLoc: "nl" as const,
});

const json = (body: { components?: { toJSON(): unknown }[] }) => (body.components ?? []).map((c) => c.toJSON() as any);
const walk = (n: unknown, f: (o: any) => void) => {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, f));
  if (!n || typeof n !== "object") return;
  f(n);
  Object.values(n as object).forEach((v) => walk(v, f));
};
const buttons = (body: any) => {
  const out: any[] = [];
  walk(json(body), (o) => o.type === 2 && out.push(o));
  return out;
};
const texts = (body: any) => {
  const out: string[] = [];
  walk(json(body), (o) => o.type === 10 && out.push(o.content));
  return out;
};
const gallery = (body: any) => {
  let g: any = null;
  walk(json(body), (o) => o.type === 12 && (g ??= o));
  return g;
};
const nodes = (body: any) => {
  let n = 0;
  walk(json(body), (o) => typeof o.type === "number" && n++);
  return n;
};

const startFor = async (ctx = ctxFor("5001")) => {
  const f = fake();
  await startQuiz(f.i, ctx as never, L);
  return { f, sid: buttons(f.last())[0]!.custom_id.split(":")[3] as string };
};
const press = async (ctx: ReturnType<typeof ctxFor>, customId: string) => {
  const f = fake(customId);
  await onQuizButton(f.i, ctx as never, customId.split(":").slice(2));
  return f;
};
/** Answer the current question (pick option `pick`), then press Volgende; returns the next message. */
const playQuestion = async (ctx: ReturnType<typeof ctxFor>, sid: string, index: number, pick: number) => {
  await press(ctx, `wr:quiz:a:${sid}:${index}:${pick}`);
  return press(ctx, `wr:quiz:next:${sid}`);
};

describe("solo quiz", () => {
  test("quiz question shows a picture and shape buttons", async () => {
    const { f } = await startFor();
    const body = f.last();
    expect(f.calls[0]!.method).toBe("reply");
    expect(body.files).toHaveLength(1);
    expect(gallery(body)).not.toBeNull();
    expect(gallery(body).items[0].description).toContain("Vraag 1");
    // No Container: the picture is the message.
    expect(json(body).some((c) => c.type === 17)).toBe(false);
    const b = buttons(body);
    expect(b).toHaveLength(4);
    expect(b.every((x) => x.emoji?.name)).toBe(true);
    expect(b[0].label).toContain("Eerste");
  });

  test("quiz feedback marks your pick and the right answer", async () => {
    const ctx = ctxFor("5002");
    const { sid } = await startFor(ctx);
    const f = await press(ctx, `wr:quiz:a:${sid}:0:0`);
    expect(f.calls[0]!.method).toBe("update");
    const body = f.last();
    expect(body.files).toHaveLength(1);
    const alt = gallery(body).items[0].description as string;
    expect(alt).toContain("Tweede"); // the right answer
    expect(alt).toContain("Eerste"); // your pick
    const quote = texts(body).find((t) => t.startsWith("> "))!;
    expect(quote).toBeTruthy();
    expect(quote.length).toBeLessThanOrEqual(600);
    const next = buttons(body).at(-1)!;
    expect(next.custom_id).toBe(`wr:quiz:next:${sid}`);
    expect(next.style).toBe(1);
    // Someone else cannot press it.
    const other = await press(ctxFor("5099"), `wr:quiz:next:${sid}`);
    expect(String(other.last().content)).toContain(copy("nl").common.notYours);
  });

  test("quiz result offers Bekijk je fouten only after a mistake", async () => {
    const perfectCtx = ctxFor("5003");
    const p = await startFor(perfectCtx);
    await playQuestion(perfectCtx, p.sid, 0, 1);
    await playQuestion(perfectCtx, p.sid, 1, 1);
    const done = await playQuestion(perfectCtx, p.sid, 2, 1);
    expect(done.last().files).toHaveLength(1);
    expect(buttons(done.last()).some((b) => b.custom_id?.startsWith("wr:review:q:"))).toBe(false);
    expect(buttons(done.last()).some((b) => b.custom_id?.startsWith("wr:quiz:start:"))).toBe(true);

    const ctx = ctxFor("5004");
    const s = await startFor(ctx);
    await playQuestion(ctx, s.sid, 0, 0);
    await playQuestion(ctx, s.sid, 1, 1);
    const res = await playQuestion(ctx, s.sid, 2, 1);
    const rb = buttons(res.last()).find((b) => b.custom_id?.startsWith("wr:review:q:"))!;
    expect(rb).toBeTruthy();
    const entry = reviews.get(rb.custom_id.split(":")[3])!;
    expect(entry.ownerDiscordId).toBe("5004");
    expect(entry.items).toHaveLength(1);
    expect(entry.items[0]!.given).toBe("Eerste");
  });
});

test("a guest's quiz result hints at /link as a clickable command", async () => {
  setCommandIds([{ id: "111", name: "link" }]);
  try {
    const ctx = ctxFor("5005");
    const s = await startFor(ctx);
    await playQuestion(ctx, s.sid, 0, 1);
    await playQuestion(ctx, s.sid, 1, 1);
    const done = await playQuestion(ctx, s.sid, 2, 1);
    expect(texts(done.last()).join("\n")).toContain("</link:111>");
  } finally {
    setCommandIds([]);
  }
});

describe("true/false mistakes", () => {
  test("an English player's true/false mistake reads True/False, a Dutch one Waar/Niet waar", async () => {
    db.insert(schema.lesson).values({ id: "dq-l3", readerId: "dq-reader", code: "9.9T", title: "Waar of niet", week: 1, position: 2, startPage: 1, endPage: 2, status: "ready" }).run();
    db.insert(schema.question).values({ id: "dq-tf", lessonId: "dq-l3", type: "tf", prompt: "De aarde is rond", difficulty: 0, data: { type: "tf", answer: true, explanation: "" } as never }).run();
    const run = async (discordId: string, loc: "nl" | "en") => {
      const ctx = { ...ctxFor(discordId), loc, c: copy(loc) };
      const f = fake();
      await startQuiz(f.i, ctx as never, "dq-l3");
      const sid = buttons(f.last())[0]!.custom_id.split(":")[3] as string;
      const res = await playQuestion(ctx, sid, 0, 0); // pick 0 is "false": wrong
      const rb = buttons(res.last()).find((b) => b.custom_id?.startsWith("wr:review:q:"))!;
      return reviews.get(rb.custom_id.split(":")[3])!.items[0]!;
    };
    const en = await run("5201", "en");
    expect([en.given, en.right]).toEqual(["False", "True"]);
    const nl = await run("5202", "nl");
    expect([nl.given, nl.right]).toEqual([copy("nl").common.false, copy("nl").common.true]);
  });
});

describe("fill and order", () => {
  test("fill and order feedback uses Jouw antwoord / Goed antwoord panels and keeps question_result", async () => {
    db.insert(schema.lesson).values({ id: "dq-l2", readerId: "dq-reader", code: "9.9R", title: "Vul", week: 1, position: 1, startPage: 1, endPage: 2, status: "ready" }).run();
    db.insert(schema.question).values({ id: "dq-fill", lessonId: "dq-l2", type: "fill", prompt: "Vul in", difficulty: 0, data: { type: "fill", answers: ["kat"], explanation: "" } as never }).run();
    db.insert(schema.question).values({ id: "dq-ord", lessonId: "dq-l2", type: "order", prompt: "Orden", difficulty: 1, data: { type: "order", items: ["een", "twee", "drie"], explanation: "Tellen." } as never }).run();
    db.insert(schema.user).values({ id: "dq-user2", name: "DQ2", email: "dq2@student.windesheim.nl" }).onConflictDoNothing().run();
    const ctx = ctxFor("5100", "dq-user2");
    const f = fake();
    await startQuiz(f.i, ctx as never, "dq-l2");
    const fillBtn = buttons(f.last())[0]!;
    expect(fillBtn.custom_id.startsWith("wr:quiz:fill:")).toBe(true);
    const sid = fillBtn.custom_id.split(":")[3]!;
    const sub = fake();
    const mi = { ...(sub.i as object), fields: { getTextInputValue: () => "hond" }, isFromMessage: () => true, isModalSubmit: () => true } as never;
    await onQuizModal(mi, ctx as never, ["fillsubmit", sid, "0"]);
    const body = sub.last();
    expect(gallery(body).items[0].description).toContain("kat");
    expect(gallery(body).items[0].description).toContain("hond");
    expect(db.select().from(schema.questionResult).where(eq(schema.questionResult.questionId, "dq-fill")).get()?.lastCorrect).toBe(false);
    const next = await press(ctx, `wr:quiz:next:${sid}`);
    expect(buttons(next.last())[0]!.custom_id.startsWith("wr:quiz:order:")).toBe(true);
  });
});

test("a quiz question with more than six options shows six buttons, each with its shape", async () => {
  db.insert(schema.lesson).values({ id: "dq-l4", readerId: "dq-reader", code: "9.9E", title: "Acht", week: 1, position: 3, startPage: 1, endPage: 2, status: "ready" }).run();
  db.insert(schema.question)
    .values({ id: "dq-eight", lessonId: "dq-l4", type: "mc", prompt: "Acht opties", difficulty: 0, data: { type: "mc", options: ["a", "b", "c", "d", "e", "f", "g", "h"], answer: 1, explanation: "" } })
    .run();
  const f = fake();
  await startQuiz(f.i, ctxFor("5200") as never, "dq-l4");
  const answers = buttons(f.last()).filter((b) => b.custom_id?.startsWith("wr:quiz:a:"));
  expect(answers).toHaveLength(6);
  expect(answers.every((b) => !!b.emoji?.name)).toBe(true);
});

test("a right answer beyond the sixth option is shown in the last place and counts as right", async () => {
  const { emo } = await import("../server/discord/emoji");
  const { quizMistakes } = await import("../server/discord/review");
  const nato = ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];
  db.insert(schema.lesson).values({ id: "dq-l5", readerId: "dq-reader", code: "9.9F", title: "Hotel", week: 1, position: 4, startPage: 1, endPage: 2, status: "ready" }).run();
  db.insert(schema.question)
    .values({ id: "dq-hotel", lessonId: "dq-l5", type: "mc", prompt: "Welk woord?", difficulty: 0, data: { type: "mc", options: nato, answer: 7, explanation: "" } })
    .run();
  const ctx = ctxFor("5201");
  const f = fake();
  await startQuiz(f.i, ctx as never, "dq-l5");
  const answers = buttons(f.last()).filter((b) => b.custom_id?.startsWith("wr:quiz:a:"));
  expect(answers.map((b) => b.label)).toEqual(["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Hotel"]);
  expect(answers.at(-1)!.emoji.name).toBe(emo.shapeBtn("star").name);
  const picked = await press(ctx, answers.at(-1)!.custom_id);
  const alt = gallery(picked.last()).items[0].description as string;
  expect(alt).toContain("Goed!");
  expect(alt).toContain("Goed antwoord: Hotel");
  expect(alt).toContain("Jouw keuze: Hotel");
  // A wrong pick: the review shows the right answer with the shape it had on screen.
  const other = fake();
  await startQuiz(other.i, ctxFor("5202") as never, "dq-l5");
  const sid = buttons(other.last())[0]!.custom_id.split(":")[3]!;
  const wrong = await press(ctxFor("5202"), `wr:quiz:a:${sid}:0:0`);
  expect(gallery(wrong.last()).items[0].description).toContain("Helaas");
  const q = db.select().from(schema.question).where(eq(schema.question.id, "dq-hotel")).get()!;
  const [mistake] = quizMistakes({ questions: [q], results: [false], answers: ["A. Alfa"] } as never);
  expect(mistake).toMatchObject({ given: "Alfa", givenShape: "triangle", right: "Hotel", rightShape: "star" });
});

describe("review", () => {
  const mcq = { prompt: "Welk vak?", type: "mc", options: ["Psychologie", "Sociologie", "Astronomie", "Economie"], answer: 2, explanation: "Sterren." };
  battleReviews.reveal("TQB1", "1.1A Bedrijfskunde", mcq, { u1: { answer: 2, correct: true }, u2: { answer: 0, correct: false } }, ["u1", "u2"]);
  battleReviews.end("TQB1");
  const as = (id: string) => ctxFor(id.replace("discord:", ""), null, id);

  test("review: a battle player sees their mistakes, a bystander sees \"Je speelde niet mee\"", async () => {
    const c = copy("nl");
    const mine = fake("wr:review:b:TQB1");
    await onReviewButton(mine.i, { ...as("discord:7002"), me: { ...as("discord:7002").me, participant: { id: "u2", name: "U2", guest: true } } } as never, ["b", "TQB1"]);
    const body = mine.last();
    expect(mine.calls[0]!.method).toBe("reply");
    expect(body.flags & 64).toBe(64);
    const all = texts(body).join("\n\n");
    expect(all).toContain("Je fouten");
    expect(all).toContain("Welk vak?");
    expect(all).toContain("Psychologie");
    expect(all).toContain("Astronomie");
    const practise = buttons(body).find((b) => b.custom_id.startsWith("wr:mcards:start:"))!;
    expect(practise.style).toBe(1);

    const perfect = fake();
    await onReviewButton(perfect.i, { ...as("discord:7001"), me: { ...as("discord:7001").me, participant: { id: "u1", name: "U1", guest: true } } } as never, ["b", "TQB1"]);
    expect(String(perfect.last().content)).toContain(c.review.allGood);

    const bystander = fake();
    await onReviewButton(bystander.i, as("discord:7003") as never, ["b", "TQB1"]);
    expect(String(bystander.last().content)).toContain("Je speelde niet mee");

    const gone = fake();
    await onReviewButton(gone.i, as("discord:7003") as never, ["b", "NOPE"]);
    expect(String(gone.last().content)).toContain("niet meer beschikbaar");
  });

  test("a player who linked their account after the battle still finds the mistakes they made as a guest", async () => {
    battleReviews.reveal("TQB3", "Les", { index: 0, ...mcq }, { "discord:7020": { answer: 0, correct: false } }, ["discord:7020"]);
    const linked = ctxFor("7020", "u-7020", "Linked");
    const review = fake("wr:review:b:TQB3");
    await onReviewButton(review.i, linked as never, ["b", "TQB3"]);
    const all = texts(review.last()).join("\n\n");
    expect(all).toContain("Je fouten");
    expect(all).toContain("Psychologie");
    // Someone else who is linked and didn't play still gets "Je speelde niet mee".
    const other = fake("wr:review:b:TQB3");
    await onReviewButton(other.i, ctxFor("7021", "u-7021", "Other") as never, ["b", "TQB3"]);
    expect(String(other.last().content)).toContain("Je speelde niet mee");
  });

  test("a true/false battle mistake shows in the viewer's own language, in the review and on the card", async () => {
    battleReviews.reveal("TQB2", "Les", { prompt: "Zon is een ster", type: "tf", answer: true, explanation: "" }, { u3: { answer: false, correct: false } }, ["u3"]);
    const en = { ...ctxFor("7004", null, "U3"), loc: "en" as const, c: copy("en") };
    const me = { ...en, me: { ...en.me, participant: { id: "u3", name: "U3", guest: true } } };
    const review = fake("wr:review:b:TQB2");
    await onReviewButton(review.i, me as never, ["b", "TQB2"]);
    const text = texts(review.last()).join("\n");
    expect(text).toContain("False");
    expect(text).toContain("True");
    expect(text).not.toContain("Waar");
    // The practice card's back names the right answer in English too.
    const deck = buttons(review.last()).find((b) => b.custom_id.startsWith("wr:mcards:start:"))!.custom_id.split(":")[3];
    const start = fake();
    await onMistakeCards(start.i, me as never, ["start", deck]);
    const did = buttons(start.last()).find((b) => b.custom_id.startsWith("wr:mcards:flip:"))!.custom_id.split(":")[3];
    const flip = fake();
    await onMistakeCards(flip.i, me as never, ["flip", did]);
    const alt = gallery(flip.last()).items[0].description;
    expect(alt).toContain("True");
    expect(alt).not.toContain("Waar");
  });

  test("a quiz review belongs to its owner and expires with a hint", async () => {
    const id = reviews.create({ ownerDiscordId: "7010", title: "T", items: [{ prompt: "P", given: "a", givenShape: null, right: "b", rightShape: null, explanation: null }], createdAt: Date.now() });
    const other = fake();
    await onReviewButton(other.i, ctxFor("7011") as never, ["q", id]);
    expect(String(other.last().content)).toContain(copy("nl").common.notYours);
    const gone = fake();
    await onReviewButton(gone.i, ctxFor("7010") as never, ["q", "zzzz"]);
    expect(String(gone.last().content)).toContain("quiz");
  });

  test("mistake flashcards: Nog niet requeues, Ken ik finishes, no XP is awarded", async () => {
    db.insert(schema.user).values({ id: "dq-user", name: "DQ", email: "dq@student.windesheim.nl" }).onConflictDoNothing().run();
    db.insert(schema.userStats).values({ userId: "dq-user", xp: 100 }).onConflictDoNothing().run();
    const items = ["A", "B"].map((p) => ({ prompt: `Prompt ${p}`, given: "x", givenShape: null, right: `Right ${p}`, rightShape: null, explanation: p === "A" ? "Omdat A." : null }));
    const rid = reviews.create({ ownerDiscordId: "7020", title: "T", items, createdAt: Date.now() });
    const ctx = ctxFor("7020", "dq-user");
    const start = fake();
    await onMistakeCards(start.i, ctx as never, ["start", rid]);
    expect(start.calls[0]!.method).toBe("reply");
    expect(start.last().flags & 64).toBe(64);
    expect(start.last().files).toHaveLength(1);
    const flipBtn = buttons(start.last()).find((b) => b.custom_id.startsWith("wr:mcards:flip:"))!;
    expect(flipBtn.style).toBe(1);
    const did = flipBtn.custom_id.split(":")[3];

    const flip = fake();
    await onMistakeCards(flip.i, ctx as never, ["flip", did]);
    expect(texts(flip.last()).some((t) => t.startsWith("> Omdat A."))).toBe(true);
    const ids = buttons(flip.last()).map((b) => b.custom_id.split(":")[2]);
    expect(ids).toEqual(["notyet", "know"]);

    // Nog niet: card A goes to the back, B is next.
    const notYet = fake();
    await onMistakeCards(notYet.i, ctx as never, ["notyet", did]);
    expect(gallery(notYet.last()).items[0].description).toContain("Prompt B");
    // Ken ik B (flip first), then A.
    await onMistakeCards(fake().i, ctx as never, ["flip", did]);
    const knowB = fake();
    await onMistakeCards(knowB.i, ctx as never, ["know", did]);
    expect(gallery(knowB.last()).items[0].description).toContain("Prompt A");
    await onMistakeCards(fake().i, ctx as never, ["flip", did]);
    const done = fake();
    await onMistakeCards(done.i, ctx as never, ["know", did]);
    expect(buttons(done.last())).toHaveLength(0);
    const { emo } = await import("../server/discord/emoji");
    expect(texts(done.last())).toEqual([`${emo.txt("sparkles")} Klaar! Je kent nu **2 van de 2** vragen.`]);
    expect(db.select().from(schema.userStats).where(eq(schema.userStats.userId, "dq-user")).get()!.xp).toBe(100);
    // Somebody else's deck is not theirs.
    const stolen = fake();
    await onMistakeCards(stolen.i, ctxFor("7021") as never, ["start", rid]);
    expect(String(stolen.last().content)).toContain(copy("nl").common.notYours);
  });
});

describe("flashcards", () => {
  test("flashcard front and back are pictures; guests rate with Nog niet / Ken ik", async () => {
    const ctx = ctxFor("7030");
    const start = fake();
    await startCards(start.i, ctx as never, L);
    expect(start.last().files).toHaveLength(1);
    const flip = buttons(start.last())[0]!;
    expect(flip.style).toBe(1);
    const sid = flip.custom_id.split(":")[3];
    const back = fake();
    await onCardsButton(back.i, ctx as never, ["flip", sid]);
    expect(back.last().files).toHaveLength(1);
    expect(buttons(back.last())).toHaveLength(2);
    let last = back;
    for (let n = 0; n < 2; n++) {
      last = fake();
      await onCardsButton(last.i, ctx as never, ["rate", sid, "3"]);
      if (n === 0) await onCardsButton(fake().i, ctx as never, ["flip", sid]);
    }
    expect(last.last().files).toHaveLength(1);
    expect(buttons(last.last()).some((b) => b.custom_id?.startsWith("wr:cards:start:"))).toBe(true);
  });
});

describe("limits", () => {
  test("every quiz, flashcard and review payload stays within Discord's limits", () => {
    expect(sent.length).toBeGreaterThan(15);
    for (const body of sent as any[]) {
      if (!body.components) continue;
      expect(nodes(body)).toBeLessThanOrEqual(40);
      const chars = texts(body).reduce((n, t) => n + t.length, 0);
      expect(chars).toBeLessThanOrEqual(4000);
      for (const b of buttons(body)) {
        if (b.custom_id) expect(b.custom_id.length).toBeLessThanOrEqual(100);
        if (b.label) expect(b.label.length).toBeLessThanOrEqual(80);
      }
      const g = gallery(body);
      if (g) expect(g.items[0].description.length).toBeLessThanOrEqual(1024);
    }
  });
});
