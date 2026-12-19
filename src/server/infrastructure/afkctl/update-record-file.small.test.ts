import { describe, expect, test } from "bun:test";

import { parseUpdateRecord } from "@/server/infrastructure/afkctl/update-record-file";

const COMMIT = "ab".repeat(20);

function record(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: 1,
    pid: 4321,
    from: { tag: "v0.21.0", commit: COMMIT },
    to: { tag: "v0.22.0", commit: COMMIT },
    phase: "verify",
    outcome: null,
    message: null,
    startedAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:05.000Z",
    ...overrides,
  });
}

describe("parseUpdateRecord", () => {
  test("reads a record in progress", () => {
    expect(parseUpdateRecord(record())).toEqual({
      from: { tag: "v0.21.0", commit: COMMIT },
      to: { tag: "v0.22.0", commit: COMMIT },
      phase: "verify",
      outcome: null,
      message: null,
      startedAtMs: Date.parse("2026-12-19T00:00:00.000Z"),
      updatedAtMs: Date.parse("2026-12-19T00:00:05.000Z"),
    });
  });

  test("reads a time that it cannot parse as null", () => {
    expect(
      parseUpdateRecord(record({ updatedAt: "yesterday" }))?.updatedAtMs,
    ).toBeNull();
  });

  test("reads a record that ended with a reason", () => {
    expect(
      parseUpdateRecord(
        record({ outcome: "rolled-back", message: "更新に失敗しました" }),
      ),
    ).toMatchObject({ outcome: "rolled-back", message: "更新に失敗しました" });
  });

  test("reads only the reason of a failure sentence of the update", () => {
    expect(
      parseUpdateRecord(
        record({
          outcome: "rolled-back",
          message: "更新に失敗しました: 新しいサーバーが答えませんでした。",
        }),
      )?.message,
    ).toBe("新しいサーバーが答えませんでした。");
  });

  test("reads no reason when nothing follows the front of the failure sentence", () => {
    expect(
      parseUpdateRecord(record({ message: "更新に失敗しました: " }))?.message,
    ).toBeNull();
  });

  test("reads a record without versions", () => {
    expect(parseUpdateRecord(record({ from: null, to: null }))).toMatchObject({
      from: null,
      to: null,
    });
  });

  test("cuts a message that is longer than the writer allows", () => {
    expect(
      parseUpdateRecord(record({ message: "あ".repeat(500) }))?.message,
    ).toHaveLength(300);
  });

  test("ignores fields that it does not know", () => {
    expect(parseUpdateRecord(record({ next: "later" }))).toBeDefined();
  });

  test.each<[string, string]>([
    ["text that is not JSON", "not json"],
    ["an empty text", ""],
    ["a record of a newer format", record({ format: 2 })],
    ["a record without a format", record({ format: undefined })],
    ["a phase that is unknown", record({ phase: "dance" })],
    ["an outcome that is unknown", record({ outcome: "exploded" })],
    ["a version without a commit", record({ from: { tag: "v1.0.0" } })],
    ["a missing time", record({ updatedAt: undefined })],
    ["an array", "[]"],
  ])("does not read %s", (_name, text) => {
    expect(parseUpdateRecord(text)).toBeUndefined();
  });
});
