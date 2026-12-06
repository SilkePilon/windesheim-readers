import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, ChevronLeft, ChevronRight, Layers, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PageError } from "@/components/page";
import { api } from "@/lib/api";
import { celebrate } from "@/lib/celebrate";
import { deckNext } from "@/lib/km-cards";
import { notifyError } from "@/lib/notify-error";
import { qk, useKm } from "@/lib/queries";
import type { KmCard, ReviewResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "unknown";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

/** The Flashcards tab: filter chips over the KM readers' cards, one big flip card, "Nog niet" / "Ken ik" into FSRS. */
export function KmCards() {
  const { t } = useTranslation();
  const { data: km } = useKm();
  const [readerId, setReaderId] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const params = new URLSearchParams();
  if (readerId) params.set("readerId", readerId);
  if (filter === "unknown") params.set("filter", "unknown");
  const q = params.toString();
  const { data, isLoading, isError, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: qk.kmCards(readerId, filter),
    queryFn: () => api.get<{ cards: KmCard[] }>(`/km/cards${q ? `?${q}` : ""}`),
    staleTime: 0,
    gcTime: 0,
  });

  const subjects = new Map((km?.readers ?? []).map((r) => [r.readerId, r.subject]));

  const chip = (on: boolean) =>
    cn(
      "inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-extrabold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      on ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent",
    );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div role="group" aria-label={t("km.cards.filterLabel")} className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
        <div className="flex w-max gap-2">
          <button type="button" aria-pressed={!readerId && filter === "all"} className={chip(!readerId && filter === "all")} onClick={() => { setReaderId(""); setFilter("all"); }}>
            {t("km.cards.all")}
          </button>
          {km?.readers.map((r) => (
            <button key={r.readerId} type="button" aria-pressed={readerId === r.readerId} className={chip(readerId === r.readerId)} onClick={() => setReaderId(readerId === r.readerId ? "" : r.readerId)}>
              <span lang="nl" className="sm:hidden">{r.code}</span>
              <span lang="nl" className="hidden sm:inline">{r.subject}</span>
            </button>
          ))}
          <button type="button" aria-pressed={filter === "unknown"} className={chip(filter === "unknown")} onClick={() => setFilter(filter === "unknown" ? "all" : "unknown")}>
            {t("km.cards.unknown")}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid min-h-60 place-items-center">
          <Spinner className="size-7 text-primary" />
        </div>
      ) : isError || !data ? (
        <PageError title={t("km.cards.loadFailed")} onRetry={() => void refetch()} retrying={isFetching} />
      ) : data.cards.length === 0 ? (
        <Empty filter={filter} />
      ) : (
        <Deck key={`${q}|${dataUpdatedAt}`} cards={data.cards} subjects={subjects} />
      )}
    </div>
  );
}

function Empty({ filter }: { filter: Filter }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 rounded-[26px] bg-card px-6 py-10 text-center shadow-[0_6px_0_var(--chunky)]">
      <div className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
        <Layers className="size-7" aria-hidden />
      </div>
      <h2 className="font-heading text-lg font-semibold text-balance">{t("km.cards.emptyTitle")}</h2>
      <p className="max-w-sm text-sm font-semibold text-balance text-muted-foreground">{t(filter === "unknown" ? "km.cards.emptyUnknown" : "km.cards.emptyAll")}</p>
    </div>
  );
}

/** One fetched deck. The order stays fixed; ratings only change the local `known` flags. */
function Deck({ cards, subjects }: { cards: KmCard[]; subjects: Map<string, string> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [known, setKnown] = useState(() => new Map(cards.map((c) => [c.id, c.known])));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const card = cards[index]!;

  const go = useCallback(
    (dir: 1 | -1) => {
      setFlipped(false);
      setIndex((i) => deckNext(cards.length, i, dir));
    },
    [cards.length],
  );

  const rate = async (rating: 1 | 3) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await api.post<ReviewResult>("/review", { flashcardId: card.id, rating });
      celebrate(result, { quietXp: true });
      void qc.invalidateQueries({ queryKey: qk.me });
      setKnown((m) => new Map(m).set(card.id, rating === 3));
      go(1);
    } catch (e) {
      notifyError(e, t);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === " ") {
        if (el?.closest("button, a, [role=tab]")) return; // the control's own activation
        e.preventDefault(); // no page scroll
        if (!e.repeat) setFlipped((f) => !f);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (el?.closest("[role=tablist]")) return; // tab navigation
        e.preventDefault();
        go(e.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const nKnown = cards.reduce((n, c) => n + (known.get(c.id) ? 1 : 0), 0);
  const isKnown = known.get(card.id);

  return (
    <div className="flex flex-col gap-4">
      <p aria-live="polite" className="text-center text-sm font-bold text-muted-foreground tabular-nums">
        {t("km.cards.counter", { i: index + 1, n: cards.length, known: nKnown })}
      </p>

      {/* Re-keyed per card and side so the swing-in animation plays (off under reduced motion). */}
      <div className="[perspective:1200px]">
        <div key={`${card.id}:${flipped}`} className={cn("motion-reduce:animate-none", flipped ? "animate-card-flip" : "animate-pop")}>
          <div
            role="button"
            tabIndex={0}
            aria-pressed={flipped}
            aria-label={flipped ? undefined : t("km.cards.flip")}
            data-slot="km-flashcard"
            data-flipped={flipped}
            onClick={() => setFlipped((f) => !f)}
            className="relative flex min-h-[min(52dvh,360px)] cursor-pointer flex-col rounded-[26px] bg-card p-5 text-card-foreground shadow-[0_6px_0_var(--chunky)] outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-[360px] md:p-7"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate rounded-[8px] bg-accent px-2 py-0.5 font-heading text-[13px] font-semibold text-primary">
                <span lang="nl">{subjects.get(card.readerId)}</span> · {card.lessonCode}
              </span>
              {isKnown && (
                <span className="inline-flex shrink-0 items-center gap-1 font-extrabold text-success-shade dark:text-success">
                  <Check className="size-3.5" aria-hidden /> {t("km.cards.know")}
                </span>
              )}
            </div>
            <div className={cn("flex flex-1 flex-col", !flipped && "items-center justify-center py-6 text-center")}>
              <p className={cn("font-heading leading-tight font-semibold break-words hyphens-auto", flipped ? "mt-5 text-[22px] md:text-2xl" : "text-[26px] md:text-3xl")}>
                {card.front}
              </p>
              {flipped && (
                <>
                  <div className="my-4 h-0.5 rounded-full bg-accent" />
                  <p className="text-base leading-relaxed font-bold break-words text-foreground/85 md:text-lg">{card.back}</p>
                </>
              )}
            </div>
            {!flipped && <p className="text-center text-xs font-bold text-muted-foreground">{t("km.cards.flip")}</p>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-stretch gap-2 min-[380px]:gap-2.5">
        <Button variant="chunky-surface" size="icon-xl" aria-label={t("km.cards.previous")} onClick={() => go(-1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button variant="chunky-surface" size="xl" disabled={busy} onClick={() => void rate(1)} className="min-w-0 bg-danger px-3 min-[380px]:px-5 text-danger-foreground [--shade:var(--danger-shade)]">
          <RotateCcw aria-hidden /> {t("km.cards.notYet")}
        </Button>
        <Button variant="chunky-surface" size="xl" disabled={busy} onClick={() => void rate(3)} className="min-w-0 bg-success px-3 min-[380px]:px-5 text-success-foreground [--shade:var(--success-shade)]">
          <Check aria-hidden /> {t("km.cards.know")}
        </Button>
        <Button variant="chunky-surface" size="icon-xl" aria-label={t("km.cards.next")} onClick={() => go(1)}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <p className="hidden text-center text-xs font-bold text-muted-foreground md:block">{t("km.cards.keyHint")}</p>
    </div>
  );
}
