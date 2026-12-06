import { useTranslation } from "react-i18next";
import { CircleCheck, RotateCcw, Target, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Chip } from "@/components/game/chip";
import { KmTable } from "@/components/km/km-table";
import { roundCells, roundScore, type KmAnswer, type KmQuizQuestion } from "@/lib/km-quiz";
import type { KmMode } from "@/lib/km";
import type { KmReader } from "@/lib/types";
import { XP } from "@shared/game";
import { cn } from "@/lib/utils";

/**
 * The round's results: "g van n goed (p%)" with the title and mode, the XP the finish
 * call gave, the KM table of this round only (not tappable), the two actions and the
 * wrong answers with "Jij / Juist", explanation and source.
 */
export function KmResults({
  title,
  mode,
  questions,
  answers,
  readers,
  xp,
  finishing,
  topicOf,
  onPractiseWrong,
  onBack,
}: {
  title: string;
  mode: KmMode;
  questions: KmQuizQuestion[];
  answers: KmAnswer[];
  readers: KmReader[];
  /** XP from the finish call; null while it runs or when it failed. */
  xp: number | null;
  finishing: boolean;
  /** "Subject · Activity" of a question (the source line adds the lesson code). */
  topicOf: (q: KmQuizQuestion) => string;
  onPractiseWrong: (ids: string[]) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const score = roundScore(answers);
  const perfect = score.answered > 0 && score.correct === score.answered;
  const cells = roundCells(questions, answers);
  const shownReaders = readers.filter((r) => cells.some((c) => c.readerId === r.readerId));
  const byId = new Map(questions.map((q) => [q.id, q]));
  const wrong = answers.filter((a) => !a.correct);
  const sub = [
    title,
    mode === "test" ? t("km.practice.modeTest") : t("km.practice.modePractice"),
    score.answered < questions.length ? t("km.quiz.stoppedAt", { answered: score.answered, total: questions.length }) : null,
  ].filter(Boolean);
  const capped = xp != null && xp < score.correct * XP.quizCorrect;

  return (
    <div className="flex flex-1 flex-col gap-5 pt-4">
      <div className="flex flex-col items-center gap-3 text-center">
        <div
          className={cn(
            "flex size-20 items-center justify-center rounded-[24px] [&_svg]:size-10",
            perfect
              ? "bg-gold text-gold-foreground shadow-[0_6px_0_var(--gold-shade)]"
              : "bg-primary text-primary-foreground shadow-[0_6px_0_var(--primary-shade)]",
          )}
        >
          {perfect ? <Trophy strokeWidth={2.4} aria-hidden /> : <Target strokeWidth={2.4} aria-hidden />}
        </div>
        <h1 className="font-heading text-[26px] leading-tight font-bold text-balance tabular-nums">
          {t("km.quiz.score", { correct: score.correct, answered: score.answered, pct: score.pct })}
        </h1>
        <p className="text-sm font-bold text-balance text-muted-foreground">
          {sub.map((s, i) => (
            <span key={i}>
              {i > 0 && " · "}
              <span lang={i === 0 ? "nl" : undefined}>{s}</span>
            </span>
          ))}
        </p>
        {finishing ? (
          <Spinner className="size-5 text-muted-foreground" />
        ) : (
          xp != null && (
            <Chip tone="xp" className="animate-pop motion-reduce:animate-none">
              {t("km.quiz.xp", { n: xp })}
            </Chip>
          )
        )}
        {capped && <p className="max-w-sm text-xs font-semibold text-balance text-muted-foreground">{t("km.quiz.xpCapped")}</p>}
      </div>

      {shownReaders.length > 0 && (
        <Card className="min-w-0 gap-3 px-3 py-4 sm:px-5">
          <h2 className="px-1 font-heading text-base font-semibold sm:px-0">{t("km.quiz.roundTable")}</h2>
          <KmTable readers={shownReaders} cells={cells} />
        </Card>
      )}

      {/* Stacked at every width: the practise label is too long to share a row in the reading column. */}
      <div className="flex flex-col gap-3">
        {wrong.length > 0 && (
          <Button variant="chunky" size="xl" className="h-auto min-h-14 w-full py-3 whitespace-normal" onClick={() => onPractiseWrong(wrong.map((a) => a.id))}>
            <RotateCcw /> {t("km.quiz.practiseWrong")}
          </Button>
        )}
        <Button variant="chunky-surface" size="xl" className="h-auto min-h-14 w-full py-3 whitespace-normal" onClick={onBack}>
          {t("km.quiz.back")}
        </Button>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="px-1 font-heading text-lg font-semibold">{t("km.quiz.wrongList")}</h2>
        {wrong.length === 0 ? (
          <Card className="flex-row items-center gap-3 px-4 py-4">
            <CircleCheck className="size-6 shrink-0 text-success-shade dark:text-success" aria-hidden />
            <p className="font-bold">{t("km.quiz.allRight")}</p>
          </Card>
        ) : (
          <ol className="flex flex-col gap-3">
            {wrong.map((a) => {
              const q = byId.get(a.id);
              if (!q) return null;
              return (
                <li key={a.id}>
                  <Card className="gap-2.5 px-4 py-4">
                    <p lang="nl" className="font-heading text-xs font-semibold break-words text-muted-foreground">
                      {topicOf(q)}
                    </p>
                    <p className="font-heading text-base leading-snug font-semibold break-words">{q.prompt.replaceAll("___", "…")}</p>
                    <div className="flex flex-col gap-1 text-sm leading-snug font-bold break-words">
                      <p className="text-danger-shade dark:text-danger">{t("km.quiz.you", { answer: q.options[a.chosen] })}</p>
                      <p className="text-success-shade dark:text-success">{t("km.quiz.right", { answer: q.options[a.correctIndex] })}</p>
                    </div>
                    {a.explanation && <p className="text-sm leading-snug break-words text-muted-foreground">{a.explanation}</p>}
                    <p className="font-heading text-xs font-semibold text-muted-foreground">
                      {t("km.quiz.source", { code: q.lessonCode, from: q.pages[0], to: q.pages[1] })}
                    </p>
                  </Card>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
