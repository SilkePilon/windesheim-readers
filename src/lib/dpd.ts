/**
 * The "Koppel DPD" dialog's steps and errors, pure so bun can test them.
 * Step "email" asks DPD to mail a sign-in link; step "link" takes the pasted link.
 */
import { ApiError } from "./api";

export type DpdStep = "email" | "link";
export type DpdErrorKind = "invalidEmail" | "expired" | "unavailable" | "changed" | "empty" | "badLink" | "rateLimited" | "disabled" | "generic";

export interface DpdDialogState {
  step: DpdStep;
  busy: boolean;
  error: null | { kind: DpdErrorKind; retryAfter?: number };
  /** The address DPD was just asked to mail, shown on the link step. */
  sentTo: string | null;
}

export type DpdDialogAction =
  | { type: "submit" }
  | { type: "sent"; email: string }
  | { type: "failed"; error: unknown }
  | { type: "skip" }
  | { type: "back" }
  | { type: "invalidEmail" };

export const initialDpdDialog: DpdDialogState = { step: "email", busy: false, error: null, sentTo: null };

export function dpdDialogReducer(s: DpdDialogState, a: DpdDialogAction): DpdDialogState {
  switch (a.type) {
    case "submit":
      return { ...s, busy: true, error: null };
    case "sent":
      return { step: "link", busy: false, error: null, sentTo: a.email };
    case "failed":
      return { ...s, busy: false, error: dpdError(a.error, s.step) };
    case "skip":
      return { step: "link", busy: false, error: null, sentTo: null };
    case "back":
      return { ...initialDpdDialog };
    case "invalidEmail":
      return { ...s, error: { kind: "invalidEmail" } };
  }
}

/** Which message a failed request gets, by the step it was sent from. */
export function dpdError(e: unknown, step: DpdStep): { kind: DpdErrorKind; retryAfter?: number } {
  if (!(e instanceof ApiError)) return { kind: "generic" };
  if (e.status === 429) return e.retryAfter ? { kind: "rateLimited", retryAfter: e.retryAfter } : { kind: "rateLimited" };
  switch (e.code) {
    case "expired":
      return { kind: "expired" };
    case "unavailable":
      return { kind: "unavailable" };
    case "changed":
      return { kind: "changed" };
    case "empty":
      return { kind: "empty" };
    case "DISABLED":
      return { kind: "disabled" };
    case "BAD_LINK":
      return { kind: "badLink" };
  }
  // Other 400s are the input failing validation: a non-Windesheim address, an oversized link.
  if (e.status === 400) return { kind: step === "email" ? "invalidEmail" : "badLink" };
  return { kind: "generic" };
}

const WINDESHEIM = /^[^\s@]+@windesheim\.nl$/;

/** Trimmed and lowercased, the way the server stores it. */
export const normalizeDpdEmail = (email: string) => email.trim().toLowerCase();

export const isDpdEmail = (email: string) => WINDESHEIM.test(normalizeDpdEmail(email));

/** The address to prefill: the last one used for DPD, else the account's own when it is a Windesheim (staff-style) address. */
export function dpdPrefill(dpdEmail: string | null, accountEmail: string | undefined): string {
  if (dpdEmail) return dpdEmail;
  return accountEmail && isDpdEmail(accountEmail) ? normalizeDpdEmail(accountEmail) : "";
}
