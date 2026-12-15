import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router";
import { useMe, useSavedLocale } from "@/lib/queries";
import { AppLayout } from "@/components/app-layout";
import { PageSpinner } from "@/components/page";
import { FeedbackHost } from "@/components/feedback/feedback-host";
import LoginPage from "@/pages/login";
import HomePage from "@/pages/home";
import { PAGE_LOADERS } from "@/lib/warm-up";
import { AdminLayout } from "@/pages/admin/layout";

const LessonPage = lazy(PAGE_LOADERS.lesson);
const LessonStudyPage = lazy(PAGE_LOADERS.study);
const ReviewPage = lazy(PAGE_LOADERS.review);
const LeaderboardPage = lazy(PAGE_LOADERS.leaderboard);
const ProfilePage = lazy(PAGE_LOADERS.profile);
const BattlePage = lazy(PAGE_LOADERS.battle);
const KmPage = lazy(PAGE_LOADERS.km);
const KmPracticePage = lazy(PAGE_LOADERS.kmPractice);
const KmEpisodePage = lazy(PAGE_LOADERS.kmEpisode);
const AboutPage = lazy(() => import("@/pages/about"));
const PrivacyPage = lazy(() => import("@/pages/legal/privacy"));
const TermsPage = lazy(() => import("@/pages/legal/terms"));
const AdminReadersPage = lazy(() => import("@/pages/admin/readers"));
const AdminReaderPage = lazy(() => import("@/pages/admin/reader"));
const AdminLessonPage = lazy(() => import("@/pages/admin/lesson"));
const AdminSettingsPage = lazy(() => import("@/pages/admin/settings"));
const AdminUsersPage = lazy(() => import("@/pages/admin/users"));
const AdminFeedbackPage = lazy(() => import("@/pages/admin/feedback"));
const AdminDiscordPage = lazy(() => import("@/pages/admin/discord"));
const DiscordLinkPage = lazy(() => import("@/pages/discord-link"));
const DiscordRolesPage = lazy(() => import("@/pages/discord-roles"));
const DiscordConnectedPage = lazy(() => import("@/pages/discord-connected"));
// Dev-only art gallery; the import is dropped from production builds.
const DevWorldPage = import.meta.env.DEV ? lazy(() => import("@/pages/dev-world")) : null;

function RequireAuth({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { data: me, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <PageSpinner />;
  // `from` keeps the query too (e.g. /discord/link?code=…), so login can bring you back.
  if (!me) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  if (admin && me.user.role !== "admin") return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Old `/reader/:id/episode/:week` links (bookmarks, notifications) land on the KM player. */
function EpisodeRedirect() {
  const { id = "", week = "" } = useParams();
  return <Navigate to={`/km/luisteren/${id}/${week}`} replace />;
}

export function App() {
  useSavedLocale();
  return (
    <>
      {/* Opened with openFeedback() from the help button or an error; one per app, logged in only. */}
      <FeedbackHost />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Public: renders its own shell (app shell when logged in, standalone otherwise). */}
        <Route
          path="/about"
          element={
            <Suspense fallback={<PageSpinner />}>
              <AboutPage />
            </Suspense>
          }
        />
        <Route
          path="/privacy"
          element={
            <Suspense fallback={<PageSpinner />}>
              <PrivacyPage />
            </Suspense>
          }
        />
        <Route
          path="/terms"
          element={
            <Suspense fallback={<PageSpinner />}>
              <TermsPage />
            </Suspense>
          }
        />
        {/* Where Discord's consent screen ends; public, so logging out in between still shows why. */}
        <Route
          path="/discord/connected"
          element={
            <Suspense fallback={<PageSpinner />}>
              <DiscordConnectedPage />
            </Suspense>
          }
        />
        {DevWorldPage && (
          <Route
            path="/dev/world"
            element={
              <Suspense fallback={<PageSpinner />}>
                <DevWorldPage />
              </Suspense>
            }
          />
        )}
        {/* Full-screen study mode (cards, quiz, review session, battle play) renders here,
            outside AppLayout, so there is no dock or rail. Pages wrap themselves in
            <StudyShell>. Routes are added with their tasks. */}
        <Route
          element={
            <RequireAuth>
              <Suspense fallback={<PageSpinner />}>
                <Outlet />
              </Suspense>
            </RequireAuth>
          }
        >
          <Route path="lesson/:id/cards" element={<LessonStudyPage mode="cards" />} />
          <Route path="lesson/:id/quiz" element={<LessonStudyPage mode="quiz" />} />
          <Route path="review" element={<ReviewPage />} />
          <Route path="km/oefenen" element={<KmPracticePage />} />
          {/* Battle picks its shell itself: AppLayout to join or host, StudyShell once in a room. */}
          <Route path="battle" element={<BattlePage />} />
          <Route path="battle/:code" element={<BattlePage />} />
        </Route>
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="learn" element={<Navigate to="/" replace />} />
          <Route path="km" element={<KmPage />} />
          <Route path="lesson/:id" element={<LessonPage />} />
          <Route path="km/luisteren/:readerId/:week" element={<KmEpisodePage />} />
          {/* The old "learn the whole reader" pages: the KM replaced them. */}
          <Route path="reader/:id" element={<Navigate to="/km" replace />} />
          <Route path="reader/:id/session" element={<Navigate to="/km" replace />} />
          <Route path="reader/:id/episode/:week" element={<EpisodeRedirect />} />
          <Route path="leaderboard" element={<LeaderboardPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="discord/link" element={<DiscordLinkPage />} />
          <Route path="discord/roles" element={<DiscordRolesPage />} />
          <Route
            path="admin/*"
            element={
              <RequireAuth admin>
                <AdminLayout>
                  <Suspense fallback={<PageSpinner />}>
                    <Routes>
                      <Route index element={<AdminReadersPage />} />
                      <Route path="readers/:id" element={<AdminReaderPage />} />
                      <Route path="lessons/:id" element={<AdminLessonPage />} />
                      <Route path="settings" element={<AdminSettingsPage />} />
                      <Route path="users" element={<AdminUsersPage />} />
                      <Route path="feedback" element={<AdminFeedbackPage />} />
                      <Route path="discord" element={<AdminDiscordPage />} />
                    </Routes>
                  </Suspense>
                </AdminLayout>
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </>
  );
}
