// The Activity's own copy (the battle screens use the site's battle.* strings).
import { useTranslation } from "react-i18next";

const nl = {
  connecting: "Verbinden met Discord…",
  notInDiscord: "Open dit spel vanuit een Discord-gesprek met de Windesheim Readers-bot.",
  notConfigured: "De Discord-koppeling is nog niet ingesteld. Vraag een beheerder.",
  failed: "Verbinden lukte niet.",
  retry: "Opnieuw",
  setupTitle: "Nieuwe Quiz Battle",
  setupIntro: "Kies waar de battle over gaat. Iedereen in het gesprek kan meedoen.",
  reader: "Reader",
  weeks: "Weken",
  allWeeks: "Alles",
  week: (n: number) => `Week ${n}`,
  questions: "Vragen",
  hostPlays: "Ik speel zelf mee",
  create: "Maak battle",
  noReaders: "Er staan nog geen readers klaar voor deze server.",
  guest: "Je speelt als gast. Koppel je account met /link om XP te verdienen.",
  waiting: "Wachten op de battle…",
};
type Copy = typeof nl;
const en: Copy = {
  connecting: "Connecting to Discord…",
  notInDiscord: "Open this game from a Discord call with the Windesheim Readers bot.",
  notConfigured: "The Discord connection isn't set up yet. Ask an admin.",
  failed: "Couldn't connect.",
  retry: "Try again",
  setupTitle: "New Quiz Battle",
  setupIntro: "Pick what the battle is about. Everyone in the call can join.",
  reader: "Reader",
  weeks: "Weeks",
  allWeeks: "All",
  week: (n) => `Week ${n}`,
  questions: "Questions",
  hostPlays: "I'm playing too",
  create: "Create battle",
  noReaders: "No readers are ready for this server yet.",
  guest: "You're playing as a guest. Link your account with /link to earn XP.",
  waiting: "Waiting for the battle…",
};

export function useActivityCopy(): Copy {
  const { i18n } = useTranslation();
  return i18n.language === "en" ? en : nl;
}
