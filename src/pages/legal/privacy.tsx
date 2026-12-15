import { useTranslation } from "react-i18next";
import { PublicShell } from "@/components/public-shell";
import { PrivacyEn, PrivacyNl } from "./privacy-content";

/** Public: /privacy, in the app's language. */
export default function PrivacyPage() {
  const { i18n } = useTranslation();
  return <PublicShell>{i18n.language === "en" ? <PrivacyEn /> : <PrivacyNl />}</PublicShell>;
}
