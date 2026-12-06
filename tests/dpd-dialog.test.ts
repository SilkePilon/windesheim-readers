import { describe, expect, test } from "bun:test";
import { ApiError } from "../src/lib/api";
import { dpdDialogReducer, dpdError, dpdPrefill, initialDpdDialog, isDpdEmail, type DpdDialogState } from "../src/lib/dpd";

const api = (status: number, code: string, retryAfter?: number) => new ApiError(status, code, { error: code }, retryAfter);

describe("dpdError", () => {
  test("maps each server error to its own message", () => {
    expect(dpdError(api(410, "expired"), "link")).toEqual({ kind: "expired" });
    expect(dpdError(api(502, "unavailable"), "link")).toEqual({ kind: "unavailable" });
    expect(dpdError(api(503, "changed"), "email")).toEqual({ kind: "changed" });
    expect(dpdError(api(409, "empty"), "link")).toEqual({ kind: "empty" });
    expect(dpdError(api(503, "DISABLED"), "link")).toEqual({ kind: "disabled" });
    expect(dpdError(api(400, "BAD_LINK"), "link")).toEqual({ kind: "badLink" });
    expect(dpdError(api(500, "INTERNAL"), "link")).toEqual({ kind: "generic" });
    expect(dpdError(new TypeError("Failed to fetch"), "link")).toEqual({ kind: "generic" });
  });

  test("a 429 waits, with the time when the server gave one", () => {
    expect(dpdError(api(429, "RATE_LIMITED", 120), "email")).toEqual({ kind: "rateLimited", retryAfter: 120 });
    expect(dpdError(api(429, "RATE_LIMITED"), "link")).toEqual({ kind: "rateLimited" });
  });

  test("a validation 400 reads as a bad address on step 1 and a bad link on step 2", () => {
    expect(dpdError(api(400, "VALIDATION"), "email")).toEqual({ kind: "invalidEmail" });
    expect(dpdError(api(400, "VALIDATION"), "link")).toEqual({ kind: "badLink" });
  });
});

describe("dpdDialogReducer", () => {
  const run = (...actions: Parameters<typeof dpdDialogReducer>[1][]) =>
    actions.reduce<DpdDialogState>(dpdDialogReducer, initialDpdDialog);

  test("sending the link moves to step 2 with the address", () => {
    expect(run({ type: "submit" })).toEqual({ step: "email", busy: true, error: null, sentTo: null });
    expect(run({ type: "submit" }, { type: "sent", email: "a.b@windesheim.nl" })).toEqual({
      step: "link",
      busy: false,
      error: null,
      sentTo: "a.b@windesheim.nl",
    });
  });

  test("'Ik heb al een link' jumps to step 2 without an address; back returns to step 1", () => {
    expect(run({ type: "skip" })).toEqual({ step: "link", busy: false, error: null, sentTo: null });
    expect(run({ type: "skip" }, { type: "back" })).toEqual(initialDpdDialog);
  });

  test("a failure stays on its step with the error; the next submit clears it", () => {
    const failed = run({ type: "skip" }, { type: "submit" }, { type: "failed", error: api(410, "expired") });
    expect(failed).toEqual({ step: "link", busy: false, error: { kind: "expired" }, sentTo: null });
    expect(dpdDialogReducer(failed, { type: "submit" }).error).toBeNull();
  });

  test("a local address check shows the address error", () => {
    expect(run({ type: "invalidEmail" }).error).toEqual({ kind: "invalidEmail" });
  });
});

describe("dpd email", () => {
  test("only @windesheim.nl addresses count", () => {
    expect(isDpdEmail(" Jan.de.Vries@Windesheim.NL ")).toBe(true);
    expect(isDpdEmail("s1234567@student.windesheim.nl")).toBe(false);
    expect(isDpdEmail("x@windesheim.nl.evil.com")).toBe(false);
    expect(isDpdEmail("@windesheim.nl")).toBe(false);
  });

  test("prefills the saved DPD address, else a Windesheim account address", () => {
    expect(dpdPrefill("a.b@windesheim.nl", "c.d@windesheim.nl")).toBe("a.b@windesheim.nl");
    expect(dpdPrefill(null, "C.D@windesheim.nl")).toBe("c.d@windesheim.nl");
    expect(dpdPrefill(null, "s123@student.windesheim.nl")).toBe("");
    expect(dpdPrefill(null, undefined)).toBe("");
  });
});
