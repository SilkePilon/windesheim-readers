import { useTranslation } from "react-i18next";
import { levelTitleIndex } from "@shared/game";
import { PlayerAvatar } from "@/components/game/player-avatar";
import type { Me } from "@/lib/types";

/** The purple card at the top of the profile: avatar, name, level title and progress to the next level. */
export function ProfileCard({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const s = me.stats;
  const num = (n: number) => n.toLocaleString(i18n.language);
  const title = (t("profile.levelTitles", { returnObjects: true }) as string[])[levelTitleIndex(s.level)];
  return (
    <header className="rounded-[20px] bg-primary p-4 text-primary-foreground shadow-[0_5px_0_var(--primary-shade)]">
      <div className="flex items-center gap-3.5">
        <PlayerAvatar
          name={me.user.displayName}
          two
          className="size-16 bg-white text-[24px] text-primary shadow-[0_4px_0_var(--primary-shade)]"
        />
        <div className="min-w-0">
          <h1 className="font-heading text-[22px] leading-tight font-semibold break-words hyphens-auto">{me.user.displayName}</h1>
          <p className="text-[13px] font-extrabold text-white/80">
            {t("common.level", { n: s.level })} · {title}
          </p>
        </div>
      </div>
      <div className="mt-3.5">
        <div className="mb-1.5 flex justify-between gap-2 text-xs font-extrabold text-white/85">
          <span>{t("profile.toLevel", { n: s.level + 1 })}</span>
          <span className="tabular-nums">{`${num(s.intoLevel)} / ${num(s.levelSize)} XP`}</span>
        </div>
        <div
          role="progressbar"
          aria-label={t("profile.toLevel", { n: s.level + 1 })}
          aria-valuemin={0}
          aria-valuemax={s.levelSize}
          aria-valuenow={s.intoLevel}
          className="h-3 overflow-hidden rounded-full bg-white/20"
        >
          <div className="h-full rounded-full bg-gold shadow-[inset_0_-3px_0_var(--gold-shade)]" style={{ width: `${Math.round(s.progress * 100)}%` }} />
        </div>
      </div>
    </header>
  );
}
