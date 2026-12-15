import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Server } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** Photos in public/homelab, 900×1200 (3:4) webp. The first one is the big tile. */
const PHOTOS = [
  { src: "/homelab/rack.webp", key: "rack" },
  { src: "/homelab/displays.webp", key: "displays" },
  { src: "/homelab/minis.webp", key: "minis" },
] as const;

type PhotoKey = (typeof PHOTOS)[number]["key"];

/** True once /api/health answers OK. The service worker never caches /api, so this is live. */
function useServerUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    fetch("/api/health", { cache: "no-store", signal: ctl.signal })
      .then((r) => setUp(r.ok))
      .catch(() => {});
    return () => ctl.abort();
  }, []);
  return up;
}

/** "Where it runs": photos of the homelab the site runs on. */
export function HomelabCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useState<PhotoKey | null>(null);
  const openPhoto = PHOTOS.find((p) => p.key === open);
  const up = useServerUp();

  return (
    <Card className="gap-0 py-0">
      {/* Big photo left (2 columns, 3:4), two stacked on the right: together the same height. */}
      <div className="grid grid-cols-3 gap-1 bg-track">
        {PHOTOS.map((photo, i) => (
          <button
            key={photo.key}
            type="button"
            onClick={() => setOpen(photo.key)}
            className={cn(
              "group relative overflow-hidden outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
              i === 0 ? "col-span-2 row-span-2 aspect-[3/4]" : "min-h-0",
            )}
          >
            <img
              src={photo.src}
              alt=""
              width={900}
              height={1200}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-105"
            />
            <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm md:text-xs">
              {t(`about.homelab.caption.${photo.key}`)}
            </span>
          </button>
        ))}
      </div>

      <div className="p-5 md:p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary [&_svg]:size-5">
            <Server />
          </span>
          <h2 className="min-w-0 flex-1 font-heading text-lg font-semibold">{t("about.homelab.title")}</h2>
          {/* Only after the server answers: the service worker can show this page offline. */}
          {up && (
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success px-2.5 py-1 text-xs font-bold text-success-foreground"
              title={t("about.homelab.onlineHint")}
            >
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full rounded-full bg-success-foreground opacity-50 motion-safe:animate-ping" />
                <span className="relative inline-flex size-2 rounded-full bg-success-foreground" />
              </span>
              {t("about.homelab.online")}
            </span>
          )}
        </div>

        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{t("about.homelab.body")}</p>
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent aria-describedby={undefined} className="max-w-[calc(100%-2rem)] gap-3 p-2 sm:max-w-xl">
          {openPhoto && (
            <>
              <DialogTitle className="px-2 pt-1 pr-10 text-base">{t(`about.homelab.caption.${openPhoto.key}`)}</DialogTitle>
              <img
                src={openPhoto.src}
                alt={t(`about.homelab.photo.${openPhoto.key}`)}
                width={900}
                height={1200}
                className="max-h-[78dvh] w-full rounded-lg object-contain"
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
