// Kennismeting schema: new tables and columns exist after migrations.
import { expect, test } from "bun:test";
import { db, runMigrations } from "../server/db";
import { sql } from "drizzle-orm";

runMigrations();

const cols = (table: string) =>
  (db.all(sql.raw(`PRAGMA table_info(${table})`)) as { name: string; pk: number }[]).map((c) => c.name).sort();
const pk = (table: string) =>
  (db.all(sql.raw(`PRAGMA table_info(${table})`)) as { name: string; pk: number }[])
    .filter((c) => c.pk > 0)
    .map((c) => c.name)
    .sort();

test("added columns on existing tables", () => {
  expect(cols("question")).toContain("activity");
  expect(cols("user")).toContain("dpd_email");
  expect(cols("card_review")).toContain("last_rating");
});

test("new kennismeting tables", () => {
  expect(cols("kennismeting")).toEqual(["created_at", "date", "dpd_number", "id", "name"]);
  expect(cols("kennismeting_reader")).toEqual(["dpd_subject", "km_id", "position", "questions", "reader_id"]);
  expect(pk("kennismeting_reader")).toEqual(["km_id", "reader_id"]);
  expect(cols("km_day")).toEqual(["answered", "correct", "day", "user_id", "xp"]);
  expect(pk("km_day")).toEqual(["day", "user_id"]);
  expect(cols("dpd_result")).toEqual(["activity", "correct", "fetched_at", "km", "missed", "subject", "total", "user_id"]);
  expect(pk("dpd_result")).toEqual(["activity", "km", "subject", "user_id"]);
  expect(cols("reader_summary")).toEqual([
    "error", "generated_at", "markdown", "model", "provider", "reader_id", "source_snapshot", "status",
  ]);
  expect(pk("reader_summary")).toEqual(["reader_id"]);
});
