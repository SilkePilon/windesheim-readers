import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, Flame, Layers, Target, Trophy, Zap } from "lucide-react";
import { notify } from "@/lib/notify";
import { notifyError } from "@/lib/notify-error";
import { authClient } from "@/lib/auth-client";
import { Page } from "@/components/page";
import { api } from "@/lib/api";
import { requestErrorText } from "@/lib/error-text";
import { useInvalidateProgress, useMe, useProfileStats } from "@/lib/queries";
import { DiscordCard } from "@/components/discord-card";
import { ProfileCard } from "@/components/profile/profile-card";
import { StatTiles } from "@/components/profile/stat-tiles";
import { WeekCard } from "@/components/profile/week-card";
import { BadgeShowcase } from "@/components/profile/badge-showcase";
import { AccountCard, AppSettings, InfoSettings, ProfileSettings } from "@/components/profile/settings-cards";
import { resetFeedback } from "@/lib/feedback";
import { cn } from "@/lib/utils";

// From `lg`: a sticky profile column (card, stats, settings) beside the progress column.
// Below it: one column, and the settings come after the badges. The column wrappers are
// `display: contents` there, so each card's `order` places it in the single column.
const LAYOUT = "flex flex-col gap-4 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start lg:gap-6";
const COL = "contents lg:flex lg:flex-col lg:gap-[18px]";
// Sticky only when it fits: a column taller than the window scrolls inside itself. The
// padding keeps the cards' chunky shadows and focus rings clear of the scroll edge.
const LEFT = "lg:sticky lg:top-4 lg:-m-2 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:p-2";

export default function ProfilePage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { data: profile } = useProfileStats();
  const invalidate = useInvalidateProgress();
  const qc = useQueryClient();
  const navigate = useNavigate();

  if (!me) return <ProfileSkeleton />;
  const s = me.stats;

  const patch = async (body: Record<string, unknown>) => {
    try {
      await api.patch("/me", body);
      invalidate();
      notify.success(t("common.saved"));
    } catch (e) {
      notifyError(e, t, requestErrorText(e, t, t("common.error")));
    }
  };

  const signOut = async () => {
    await authClient.signOut();
    // No reload follows: forget the feedback draft so the next user on this device never sees it.
    resetFeedback();
    qc.clear();
    navigate("/login");
  };

  return (
    <Page wide>
      <div className={LAYOUT}>
        <div className={cn(COL, LEFT)}>
          <div className="order-1 lg:order-none">
            <ProfileCard me={me} />
          </div>
          <div className="order-2 lg:order-none">
            <StatTiles
              items={[
                { icon: Zap, value: s.xp, label: t("profile.totalXp") },
                { icon: Flame, value: s.streak, label: t("home.streak"), tone: "warning" },
                { icon: Trophy, value: s.longestStreak, label: t("profile.longestStreak") },
              ]}
            />
          </div>
          <div className="order-7 flex flex-col gap-4 lg:order-none lg:gap-[18px]">
            <ProfileSettings me={me} patch={patch} />
            <AppSettings patch={patch} />
            <InfoSettings />
            <AccountCard email={me.user.email} onSignOut={signOut} />
          </div>
        </div>

        <div className={COL}>
          <div className="order-3 lg:order-none">
            <StatTiles
              items={[
                { icon: Layers, value: profile?.stats.cards ?? null, label: t("profile.cardsReviewed") },
                { icon: Target, value: profile?.stats.quizzes ?? null, label: t("profile.quizzes") },
                { icon: BookOpenCheck, value: profile?.stats.masteredLessons ?? null, label: t("profile.lessonsMastered") },
              ]}
            />
          </div>
          <div className="order-4 lg:order-none">
            <WeekCard data={profile} streak={s.streak} weekXp={s.weekXp} />
          </div>
          <div className="order-5 lg:order-none">
            <BadgeShowcase />
          </div>
          <div className="order-6 empty:hidden lg:order-none">
            <DiscordCard />
          </div>
        </div>
      </div>
    </Page>
  );
}

/** Loading stand-in: the profile card and the first stat tiles at their real sizes. */
function ProfileSkeleton() {
  return (
    <Page wide>
      <div aria-hidden className={cn(LAYOUT, "animate-pulse motion-reduce:animate-none")}>
        <div className="flex flex-col gap-4 lg:gap-[18px]">
          <div className="h-[148px] rounded-[20px] bg-primary/40" />
          <div className="grid grid-cols-3 gap-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[89px] rounded-[20px] bg-track" />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-4 lg:gap-[18px]">
          <div className="grid grid-cols-3 gap-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[89px] rounded-[20px] bg-track" />
            ))}
          </div>
          <div className="h-[170px] rounded-[20px] bg-track" />
        </div>
      </div>
    </Page>
  );
}
