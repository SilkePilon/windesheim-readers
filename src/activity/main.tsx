// The Discord Activity: the site's quiz battle as a game window inside a Discord call.
// Separate entry (activity/index.html): no router, no service worker, no site session.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/fredoka/600.css";
import "@fontsource/fredoka/700.css";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/700.css";
import "@fontsource/nunito/800.css";
import i18n, { ensureLocale } from "@/lib/i18n";
import "../index.css";
import { ActivityApp } from "./app";

const start = () =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ActivityApp />
    </StrictMode>,
  );

ensureLocale(i18n.language as "nl" | "en").then(start, start);
