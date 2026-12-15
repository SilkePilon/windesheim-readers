import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { setLocale } from "./i18n";
import type { BadgeStatus, KmView, Leaderboard, LessonAudio, LessonDetail, Me, ProfileOverview, ReaderWithLessons } from "./types";

export const qk = {
  me: ["me"] as const,
  km: ["km"] as const,
  /** Own root (not under `km`) so KM progress invalidations never reshuffle a deck mid-session. */
  kmCards: (readerId: string, filter: string) => ["km-cards", readerId, filter] as const,
  readers: ["readers"] as const,
  lesson: (id: string) => ["lesson", id] as const,
  lessonAudio: (id: string) => ["lesson", id, "audio"] as const,
  readerEpisode: (id: string, week: number) => ["reader", id, "episode", week] as const,
  leaderboard: (p: string) => ["leaderboard", p] as const,
  badges: ["me", "badges"] as const,
  /** Under `me`, so useInvalidateProgress refreshes it too. */
  profile: ["me", "profile"] as const,
  adminFeedback: ["admin", "feedback"] as const,
  adminFeedbackCount: ["admin", "feedback", "count"] as const,
};

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: async () => {
      try {
        return await api.get<Me>("/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

/** Once logged in, the UI follows the saved user locale; a null locale (never chosen) keeps the device/browser language. */
export function useSavedLocale() {
  const { data: me } = useMe();
  const locale = me?.user.locale;
  useEffect(() => {
    if (locale) setLocale(locale);
  }, [locale]);
}

export function useReaders() {
  return useQuery({ queryKey: qk.readers, queryFn: () => api.get<ReaderWithLessons[]>("/readers") });
}

/** The active Kennismeting with this user's practice table (one cheap call; `km: null` without a KM). */
export function useKm() {
  return useQuery({ queryKey: qk.km, queryFn: () => api.get<KmView>("/km"), staleTime: 30_000 });
}

export function useLesson(id: string) {
  return useQuery({ queryKey: qk.lesson(id), queryFn: () => api.get<LessonDetail>(`/lessons/${id}`) });
}

/** Luisterles status, chapters and resume position (never any text). Polls while it is being made. */
export function useLessonAudio(id: string, opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: qk.lessonAudio(id),
    queryFn: () => api.get<LessonAudio>(`/lessons/${id}/audio`),
    refetchInterval: (q) => (opts.poll && q.state.data?.status === "generating" ? 3000 : false),
  });
}

/** Every badge with earnedAt / progress (GET /me/badges). Under the "me" key, so progress invalidation refreshes it. */
export function useBadges() {
  return useQuery({ queryKey: qk.badges, queryFn: () => api.get<BadgeStatus[]>("/me/badges") });
}

export function useProfileStats() {
  return useQuery({ queryKey: qk.profile, queryFn: () => api.get<ProfileOverview>("/me/profile") });
}

export function useLeaderboard(period: "week" | "all") {
  return useQuery({ queryKey: qk.leaderboard(period), queryFn: () => api.get<Leaderboard>(`/leaderboard?period=${period}`) });
}

/** Refresh everything that depends on XP / progress. */
export function useInvalidateProgress() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: qk.me });
    void qc.invalidateQueries({ queryKey: qk.readers });
    void qc.invalidateQueries({ queryKey: ["lesson"] });
    void qc.invalidateQueries({ queryKey: ["reader"] });
    void qc.invalidateQueries({ queryKey: ["leaderboard"] });
    // Lesson quizzes answer KM questions too, so the KM table follows.
    void qc.invalidateQueries({ queryKey: qk.km });
  };
}

/** New feedback reports, for the Beheer badge. Admins only: students never call this route. */
export function useFeedbackCount() {
  const { data: me } = useMe();
  const isAdmin = me?.user.role === "admin";
  const { data } = useQuery({
    queryKey: qk.adminFeedbackCount,
    queryFn: () => api.get<{ new: number }>("/admin/feedback/count"),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });
  return isAdmin ? (data?.new ?? 0) : 0;
}
