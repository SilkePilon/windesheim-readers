import { describe, expect, test } from "bun:test";
import { normalizeDpdLink } from "../server/lib/dpd/link";

const MAGIC = "https://dpd.hbo-ict.org/auth/magic-login?token=abc.def.ghi";
const SAFELINKS =
  "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fdpd.hbo-ict.org%2Fauth%2Fmagic-login%3Ftoken%3Dabc.def.ghi&data=05%7C02%7C%7Cd6a1b2c3e4f5%7C8a2a1b9f8c6d4e0b%7C0%7C0%7C639006000000000000%7CUnknown%7CTWFpbGZsb3d8eyJFbXB0eU1hcGkiOnRydWV9%7C0%7C%7C%7C&sdata=AbCdEf0123456789%2BxyZ%3D&reserved=0";

describe("normalizeDpdLink", () => {
  test("keeps a direct magic-login link", () => {
    expect(normalizeDpdLink(MAGIC)).toBe(MAGIC);
  });

  test("unwraps an Outlook safelinks URL", () => {
    expect(normalizeDpdLink(SAFELINKS)).toBe(MAGIC);
  });

  test("trims whitespace and newlines, also inside a wrapped link", () => {
    expect(normalizeDpdLink(`  \n${MAGIC}\n `)).toBe(MAGIC);
    expect(normalizeDpdLink(`\t${SAFELINKS.slice(0, 60)}\r\n${SAFELINKS.slice(60)}  `)).toBe(MAGIC);
  });

  test("turns a bare JWT-looking token into the magic-login URL", () => {
    expect(normalizeDpdLink(" abc.def.ghi\n")).toBe(MAGIC);
    expect(normalizeDpdLink("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.Sig-_nature")).toBe(
      "https://dpd.hbo-ict.org/auth/magic-login?token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.Sig-_nature",
    );
  });

  test("rejects every other host, path or shape", () => {
    for (const bad of [
      "https://evil.example/auth/magic-login?token=x",
      "https://dpd.hbo-ict.org.evil.example/auth/magic-login?token=x",
      "https://evil.example/?url=https%3A%2F%2Fdpd.hbo-ict.org%2Fauth%2Fmagic-login%3Ftoken%3Dabc.def.ghi",
      "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevil.example%2Fauth%2Fmagic-login%3Ftoken%3Dx",
      "http://dpd.hbo-ict.org/auth/magic-login?token=abc.def.ghi",
      "https://dpd.hbo-ict.org:8443/auth/magic-login?token=abc.def.ghi",
      "https://user:pw@dpd.hbo-ict.org/auth/magic-login?token=abc.def.ghi",
      "https://dpd.hbo-ict.org/auth/logout?token=abc.def.ghi",
      "https://dpd.hbo-ict.org/auth/magic-login",
      "https://dpd.hbo-ict.org/auth/magic-login?token=",
      "abc.def",
      "abc.def.ghi.jkl",
      "not a link",
      "",
    ]) {
      expect(normalizeDpdLink(bad)).toBeNull();
    }
  });
});
