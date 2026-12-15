import { useTranslation } from "react-i18next";
import { PublicShell } from "@/components/public-shell";
import { TermsEn, TermsNl } from "./terms-content";

/** Public: /terms, in the app's language. */
export default function TermsPage() {
  const { i18n } = useTranslation();
  return <PublicShell>{i18n.language === "en" ? <TermsEn /> : <TermsNl />}</PublicShell>;
}
