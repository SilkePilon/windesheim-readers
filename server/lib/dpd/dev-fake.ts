// A stand-in for DPD for local development and manual checks (env DPD_FAKE=1, never in
// production: see `env.dpdFake`). No network: a request always "sends" the mail, and an
// import returns the recorded session's parsed table (tests/fixtures/dpd/kms.json).
// A token containing "expired", "unavailable" or "changed" fails with that error instead.
import type { DpdKm } from "../../../shared/km";
import { DpdError, type DpdErrorKind } from "./http";

const FAILURES: DpdErrorKind[] = ["expired", "unavailable", "changed"];

export const devFakeDpd = {
  async requestDpdLink(_email: string): Promise<void> {},

  async fetchDpdResults(link: string): Promise<DpdKm[]> {
    const token = new URL(link).searchParams.get("token") ?? "";
    const fail = FAILURES.find((k) => token.includes(k));
    if (fail) throw new DpdError(fail, "simulated by DPD_FAKE");
    // Loaded only when used: the production image has no tests/ directory.
    const { default: kms } = await import("../../../tests/fixtures/dpd/kms.json");
    return structuredClone(kms) as DpdKm[];
  },
};
