import { PublicShell } from "@/components/public-shell";
import { AboutContent } from "./about-content";

export { AboutContent };

/** Public: inside the app shell when logged in, standalone with a way back to login when not. */
export default function AboutPage() {
  return (
    <PublicShell>
      <AboutContent />
    </PublicShell>
  );
}
