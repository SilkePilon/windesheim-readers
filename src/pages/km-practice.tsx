import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StudyShell } from "@/components/shell/study-shell";
import { Notice } from "@/components/notice";
import { KmQuestion } from "@/components/km/km-question";
import { KmResults } from "@/components/km/km-results";
import { ApiError, api } from "@/lib/api";
import { readKmMode, useStartPractice } from "@/lib/km";
import { initKmQuiz, kmQuizReducer, makePerms, sectionAt, sectionsOf, type KmQuizQuestion } from "@/lib/km-quiz";
import { withViewTransition } from "@/lib/motion";
import { notifyError } from "@/lib/notify-error";
import { qk, useKm } from "@/lib/queries";
import type { CheckResult, KmPracticeBody, KmReader } from "@/lib/types";
import { ACTIVITY_NAME } from "@shared/km";
import { LIMITS } from "@shared/limits";

type PracticeRes = { sessionId: string; title: string; questions: KmQuizQuestion[] };
type Load = "loading" | "ready" | "error" | "empty" | "noKm";

/** `/km/oefenen`: the full-screen KM quiz. The round's request comes in `location.state.body`. */
export default function KmPracticePage() {
  const location = useLocation();
  const body = (location.state as { body?: KmPracticeBody } | null)?.body;
  if (!body) return <Navigate to="/km" replace />;
  // A new round on the same route (wrong answers of this round): remount so the guards start over.
  return <KmPractice key={location.key} body={body} />;
}

/** The round title from the request: "Proef-KM", "Subject · Activity", "Subject", ... */
function roundTitle(body: KmPracticeBody, readers: KmReader[], t: TFunction, fallback: string): string {
  const subject = (id: string) => readers.find((r) => r.readerId === id)?.subject;
  switch (body.kind) {
    case "proef":
      return t("km.quiz.titles.proef");
    case "cell": {
      const s = subject(body.readerId);
      return s ? `${s} · ${ACTIVITY_NAME[body.activity]}` : fallback;
    }
    case "reader":
      return subject(body.readerId) ?? fallback;
    case "weak":
      return t("km.quiz.titles.weak");
    case "wrong":
      return t("km.quiz.titles.wrong");
    case "ids":
      return t("km.quiz.titles.ids");
  }
}

function KmPractice({ body }: { body: KmPracticeBody }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const startPractice = useStartPractice();
  const { data: view } = useKm();
  const readers = view?.readers ?? [];
  const [mode] = useState(readKmMode);
  const [load, setLoad] = useState<Load>("loading");
  const [round, setRound] = useState<{ sessionId: string; title: string } | null>(null);
  const [s, dispatch] = useReducer(kmQuizReducer, undefined, initKmQuiz);
  const [busy, setBusy] = useState(false);
  const [xp, setXp] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  // Synchronous guard: `busy` lags a render, so a double tap or key repeat could check twice.
  const lock = useRef(false);

  const toTable = useCallback(() => navigate("/km", { replace: true }), [navigate]);

  // Ask for the round once (the ref also covers StrictMode's double effect).
  const loading = useRef(false);
  const start = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setLoad("loading");
    try {
      const res = await api.post<PracticeRes>("/km/practice", body);
      setRound({ sessionId: res.sessionId, title: res.title });
      dispatch({ type: "start", questions: res.questions, mode, perms: makePerms(res.questions.length) });
      setLoad("ready");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setLoad(code === "NO_KM" ? "noKm" : code === "EMPTY" || code === "NOT_KM" ? "empty" : "error");
    } finally {
      loading.current = false;
    }
  }, [body, mode]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const q = s.questions[s.index];
  const perm = s.perms[s.index];

  /** Checks a stored option index; true when the answer was recorded. */
  const check = useCallback(
    async (stored: number) => {
      if (!q || !round || lock.current) return false;
      lock.current = true;
      setBusy(true);
      try {
        const res = await api.post<CheckResult>(`/questions/${q.id}/check`, { sessionId: round.sessionId, answer: stored });
        dispatch({ type: "checked", correct: res.correct, correctIndex: res.correctAnswer as number, explanation: res.explanation ?? "" });
        return true;
      } catch (e) {
        notifyError(e, t);
        // The session lives in server memory: after a restart, show what was answered so far.
        if (e instanceof ApiError && e.code === "NO_SESSION") dispatch({ type: "stop" });
        return false;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [q, round, t],
  );

  const answered = s.answers.length > s.index;
  const onChoose = useCallback(
    (k: number) => {
      if (!perm || answered || lock.current) return;
      dispatch({ type: "choose", k });
      if (mode === "practice") void check(perm[k]!);
    },
    [perm, answered, mode, check],
  );

  const advance = useCallback(() => {
    withViewTransition("quiz", () => {
      dispatch({ type: "next" });
      window.scrollTo({ top: 0 });
    });
  }, []);
  const onNext = useCallback(async () => {
    if (mode === "practice") return advance();
    // Test mode: check the marked option silently, then move on.
    if (s.picked == null || !perm || lock.current) return;
    if (await check(perm[s.picked]!)) advance();
  }, [mode, s.picked, perm, check, advance]);

  const onStop = useCallback(() => dispatch({ type: "stop" }), []);

  // Stopped before answering anything: back to the table.
  useEffect(() => {
    if (s.phase === "exit") toTable();
  }, [s.phase, toTable]);

  // Entering the results: finish once (XP), then refresh the table and the XP numbers.
  const finished = useRef(false);
  useEffect(() => {
    if (s.phase !== "results" || !round || finished.current) return;
    finished.current = true;
    window.scrollTo({ top: 0 });
    setFinishing(true);
    api
      .post<{ answered: number; correct: number; xp: number }>(`/km/practice/${round.sessionId}/finish`)
      .then((res) => setXp(res.xp))
      .catch(() => setXp(null))
      .finally(() => {
        setFinishing(false);
        // The answers were stored on each check, so the table changed even if the finish failed.
        void qc.invalidateQueries({ queryKey: qk.km });
        void qc.invalidateQueries({ queryKey: qk.me });
      });
  }, [s.phase, round, qc]);

  const readerOf = (id: string) => readers.find((r) => r.readerId === id);
  const topicOf = (qq: KmQuizQuestion) =>
    [readerOf(qq.readerId)?.subject, qq.activity ? ACTIVITY_NAME[qq.activity] : null].filter(Boolean).join(" · ");
  const sections = body.kind === "proef" ? sectionsOf(s.questions) : [];
  const at = sectionAt(sections, s.index);
  const section = at
    ? { n: at.number + 1, count: sections.length, subject: readerOf(at.section.readerId)?.subject ?? "", starts: s.index === at.section.start }
    : null;
  const title = round ? roundTitle(body, readers, t, round.title) : "";

  let content: ReactNode;
  if (load === "loading") {
    content = (
      <Centered>
        <Spinner className="size-7 text-primary" />
      </Centered>
    );
  } else if (load === "error") {
    content = (
      <Centered>
        <Notice
          className="w-full max-w-md"
          title={t("km.quiz.loadFailed")}
          description={t("common.errorHint")}
          action={
            <Button variant="chunky" size="lg" onClick={() => void start()}>
              {t("common.retry")}
            </Button>
          }
        />
      </Centered>
    );
  } else if (load === "empty" || load === "noKm") {
    content = (
      <Centered>
        <div className="flex size-16 items-center justify-center rounded-[20px] bg-card text-primary shadow-[0_5px_0_var(--chunky)] [&_svg]:size-8">
          <ListChecks aria-hidden />
        </div>
        <h1 className="font-heading text-2xl font-semibold text-balance">{load === "noKm" ? t("km.none") : t("km.quiz.empty")}</h1>
        <p className="max-w-sm text-[15px] font-semibold text-balance text-muted-foreground">
          {load === "noKm" ? t("km.noneHint") : t("km.quiz.emptyHint")}
        </p>
        <Button variant="chunky-surface" size="xl" onClick={toTable}>
          {t("km.quiz.back")}
        </Button>
      </Centered>
    );
  } else if (s.phase === "results") {
    content = (
      <KmResults
        title={title}
        mode={mode}
        questions={s.questions}
        answers={s.answers}
        readers={readers}
        xp={xp}
        finishing={finishing}
        topicOf={topicOf}
        // The server takes at most LIMITS.kmIds.max ids: a longer round practises its first ones.
        onPractiseWrong={(ids) => startPractice({ kind: "ids", ids: ids.slice(0, LIMITS.kmIds.max) }, { replace: true })}
        onBack={toTable}
      />
    );
  } else if (q && perm) {
    content = (
      <KmQuestion
        key={q.id}
        question={q}
        perm={perm}
        mode={mode}
        index={s.index}
        total={s.questions.length}
        label={[topicOf(q), q.lessonCode].filter(Boolean).join(" · ")}
        section={section}
        picked={s.picked}
        reveal={s.reveal}
        busy={busy}
        onChoose={onChoose}
        onNext={() => void onNext()}
        onStop={onStop}
      />
    );
  }

  const progress = s.phase === "results" ? 1 : s.questions.length ? s.answers.length / s.questions.length : 0;
  // The close button: before results it is "stop" (results with ≥ 1 answer), after it leaves.
  const close = s.phase === "question" ? onStop : toTable;

  return (
    <StudyShell onClose={close} progress={load === "ready" ? progress : undefined}>
      {content}
    </StudyShell>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4 py-10 text-center">{children}</div>;
}
