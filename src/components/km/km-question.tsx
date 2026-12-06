import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FeedbackSheet } from "@/components/game/feedback-sheet";
import { QuestionPrompt } from "@/components/quiz";
import { OptionButton } from "@/components/question-input";
import { optionLetter, type KmQuizQuestion, type KmQuizState } from "@/lib/km-quiz";
import type { KmMode } from "@/lib/km";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/** 1–4 or A–D to a display position, else -1. */
function keyToChoice(key: string): number {
  if (key.length !== 1) return -1;
  const n = "1234".indexOf(key);
  return n >= 0 ? n : "abcd".indexOf(key.toLowerCase());
}

/**
 * One KM question: "Vraag i van n" with the stop link, the "Subject · Activity · code" label,
 * the prompt and the 4 options A–D in this question's shuffled order (`perm[k]` = stored index).
 * Practice mode: a pick is checked by the page, then green/red and the feedback sheet.
 * Test mode: a pick only marks it; "Volgende" checks and moves on.
 * Keys: 1–4 / A–D choose, Enter goes next (ignored while typing).
 */
export function KmQuestion({
  question: q,
  perm,
  mode,
  index,
  total,
  label,
  section,
  picked,
  reveal,
  busy,
  onChoose,
  onNext,
  onStop,
}: {
  question: KmQuizQuestion;
  perm: number[];
  mode: KmMode;
  index: number;
  total: number;
  /** "Subject · Activity · lesson code". */
  label: string;
  /** A practice kennismeting goes by section: where this question sits (null in other rounds). */
  section?: { n: number; count: number; subject: string; starts: boolean } | null;
  picked: number | null;
  reveal: KmQuizState["reveal"];
  busy: boolean;
  onChoose: (k: number) => void;
  onNext: () => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  const isLast = index + 1 >= total;
  const canNext = mode === "practice" ? !!reveal : picked != null;
  const nextLabel = isLast ? t("km.quiz.toResults") : t("common.next");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") {
        // A focused button (the sheet's next button, the stop link) handles its own Enter;
        // a focused answer option (aria-pressed) means "next" like anywhere else.
        if (e.target instanceof HTMLElement && e.target.closest("button:not([aria-pressed]), a")) return;
        e.preventDefault();
        if (canNext) onNext();
        return;
      }
      const k = keyToChoice(e.key);
      if (k < 0) return;
      e.preventDefault();
      onChoose(k);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canNext, onChoose, onNext]);

  const correctPos = reveal ? perm.indexOf(reveal.correctIndex) : -1;

  return (
    <div className="flex flex-1 flex-col gap-5 pt-3">
      {/* Named during the "next question" view transition. */}
      <div className="vt-quiz-question flex flex-col gap-5">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-heading text-sm font-bold tabular-nums">{t("quiz.question", { i: index + 1, n: total })}</p>
            <button
              type="button"
              onClick={onStop}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md text-sm font-bold text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Flag className="size-3.5" strokeWidth={2.5} aria-hidden />
              {t("km.quiz.stop")}
            </button>
          </div>
          {section && (
            <div className="space-y-1">
              <p lang="nl" className="inline-block rounded-full bg-secondary px-3 py-1 font-heading text-xs font-bold text-secondary-foreground">
                {t("km.quiz.section", { n: section.n, count: section.count, subject: section.subject })}
              </p>
              {section.starts && section.n > 1 && (
                <p lang="nl" role="status" className="font-heading text-sm font-bold text-primary">
                  {t("km.quiz.nextSection", { subject: section.subject })}
                </p>
              )}
            </div>
          )}
          <p lang="nl" className="font-heading text-sm font-semibold break-words text-muted-foreground">
            {label}
          </p>
          <QuestionPrompt text={q.prompt} />
        </div>

        <div className="grid gap-3" role="group" aria-label={t("quiz.question", { i: index + 1, n: total })}>
          {perm.map((stored, k) => {
            const state = reveal ? (k === correctPos ? "correct" : k === picked ? "wrong" : null) : null;
            return (
              <OptionButton
                key={stored}
                marker={optionLetter(k)}
                selected={picked === k}
                state={state}
                disabled={!!reveal || (busy && mode === "practice")}
                onClick={() => onChoose(k)}
              >
                {q.options[stored]}
              </OptionButton>
            );
          })}
        </div>
      </div>

      <p className="hidden text-center text-xs font-semibold text-muted-foreground md:block">{t("km.quiz.keys")}</p>

      {mode === "practice" ? (
        reveal && (
          <FeedbackSheet
            tone={reveal.correct ? "success" : "danger"}
            title={reveal.correct ? t("km.quiz.good") : t("km.quiz.wrong", { letter: optionLetter(correctPos) })}
            body={
              <>
                {reveal.explanation && <p className="mb-1">{reveal.explanation}</p>}
                <p className="font-heading font-semibold opacity-80">
                  {t("km.quiz.source", { code: q.lessonCode, from: q.pages[0], to: q.pages[1] })}
                </p>
              </>
            }
            nextLabel={nextLabel}
            onNext={onNext}
          />
        )
      ) : (
        <div className="sticky bottom-0 mt-auto bg-gradient-to-t from-background from-70% to-transparent pt-3 pb-[calc(4px+env(safe-area-inset-bottom))]">
          <Button variant="chunky" size="xl" className="w-full" onClick={onNext} disabled={picked == null || busy}>
            {busy && <Spinner />}
            {nextLabel}
            {!busy && <ChevronRight strokeWidth={2.5} />}
          </Button>
        </div>
      )}
    </div>
  );
}
