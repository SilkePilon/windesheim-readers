import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { setLocale } from "./i18n";
import type { BadgeStatus, KmView, Leaderboard, LessonAudio, LessonDetail, Me, ReaderConceptMap, ReaderLearn, ReaderWithLessons } from "./types";

export const qk = {
  me: ["me"] as const,
  km: ["km"] as const,
  readers: ["readers"] as const,
  lesson: (id: string) => ["lesson", id] as const,
  lessonAudio: (id: string) => ["lesson", id, "audio"] as const,
  readerLearn: (id: string) => ["reader", id, "learn"] as const,
  readerEpisode: (id: string, week: number) => ["reader", id, "episode", week] as const,
  conceptMap: (id: string) => ["reader", id, "concept-map"] as const,
  leaderboard: (p: string) => ["leaderboard", p] as const,
  badges: ["me", "badges"] as const,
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

/** The whole-reader learning overview; idle without an id. */
export function useReaderLearn(id: string | undefined) {
  return useQuery({
    queryKey: qk.readerLearn(id ?? ""),
    queryFn: () => api.get<ReaderLearn>(`/readers/${id}/learn`),
    enabled: !!id,
    staleTime: 30_000,
  });
}

/** The reader's concept map with mastery per lesson (under "reader", so progress refreshes the tones). A 404 is not retried. */
export function useConceptMap(readerId: string) {
  return useQuery({
    queryKey: qk.conceptMap(readerId),
    queryFn: () => api.get<ReaderConceptMap>(`/readers/${readerId}/concept-map`),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
    staleTime: 30_000,
  });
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
