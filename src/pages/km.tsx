import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { ClipboardCheck, Hourglass } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageError, PageSpinner } from "@/components/page";
import { KM_TABS, KmHeader, KmTabs, type KmTab } from "@/components/km/km-header";
import { KmCards } from "@/components/km/km-cards";
import { KmListen } from "@/components/km/km-listen";
import { KmLegend, KmTable } from "@/components/km/km-table";
import { PracticePanel } from "@/components/km/practice-panel";
import { useStartPractice } from "@/lib/km";
import { useKm } from "@/lib/queries";
import type { KmView } from "@/lib/types";

/** `/km`: the active Kennismeting with its four sections (`?tab=`), Oefentoets by default. */
export default function KmPage() {
  const { t } = useTranslation();
  const { data, isError, isFetching, refetch } = useKm();
  const [params, setParams] = useSearchParams();
  const tab: KmTab = KM_TABS.find((x) => x === params.get("tab")) ?? "oefentoets";

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  if (isError && !data) return <PageError title={t("km.loadFailed")} onRetry={() => void refetch()} retrying={isFetching} />;
  if (!data) return <PageSpinner />;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-5 pb-4 md:px-8 md:py-8">
      {!data.km ? (
        <NoKm />
      ) : (
        <>
          <KmHeader km={data.km} readers={data.readers} />
          <div className="mt-4 mb-4 md:mt-5 md:mb-6">
            <KmTabs value={tab} onChange={(next) => setParams(next === "oefentoets" ? {} : { tab: next }, { replace: true })} />
          </div>
          <div role="tabpanel" id="km-panel" aria-labelledby={`km-tab-${tab}`}>
            {tab === "oefentoets" ? <Oefentoets view={data} /> : tab === "kaarten" ? <KmCards /> : tab === "luisteren" ? <KmListen /> : <ComingSoon />}
          </div>
        </>
      )}
    </div>
  );
}

function Oefentoets({ view }: { view: KmView }) {
  const { t } = useTranslation();
  const start = useStartPractice();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_23rem]">
      <Card className="min-w-0 gap-3 px-3 py-4 sm:px-5 sm:py-5">
        <div className="flex flex-col gap-1 px-1 sm:px-0">
          <h2 className="font-heading text-lg font-semibold">{t("km.table.title")}</h2>
          <p className="text-sm font-semibold text-muted-foreground">{t("km.table.hint")}</p>
        </div>
        <KmTable
          readers={view.readers}
          cells={view.cells}
          onCell={(readerId, activity) => start({ kind: "cell", readerId, activity })}
        />
        <KmLegend className="px-1 sm:px-0" />
      </Card>
      <PracticePanel view={view} onStart={start} />
    </div>
  );
}

function ComingSoon() {
  const { t } = useTranslation();
  return (
    <Card className="items-center gap-3 px-6 py-10 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
        <Hourglass className="size-7" aria-hidden />
      </div>
      <h2 className="font-heading text-lg font-semibold text-balance">{t("km.soon.title")}</h2>
      <p className="max-w-sm text-sm font-semibold text-balance text-muted-foreground">{t("km.soon.hint")}</p>
    </Card>
  );
}

function NoKm() {
  const { t } = useTranslation();
  return (
    <Card className="mx-auto max-w-xl items-center gap-3 px-6 py-10 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
        <ClipboardCheck className="size-7" aria-hidden />
      </div>
      <h1 className="font-heading text-lg font-semibold text-balance">{t("km.none")}</h1>
      <p className="max-w-sm text-sm font-semibold text-balance text-muted-foreground">{t("km.noneHint")}</p>
    </Card>
  );
}
