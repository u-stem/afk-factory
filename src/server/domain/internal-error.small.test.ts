import { describe, expect, test } from "bun:test";

import {
  exceptionKind,
  internalErrorBucket,
  isInternalErrorKind,
  isInternalErrorSource,
  RETURNED_FAILURES,
} from "@/server/domain/internal-error";

function error(name: unknown, code?: unknown) {
  return { name, code };
}

describe("exceptionKind", () => {
  test.each([
    ["a name", [error("TypeError")], "TypeError"],
    ["an exception", [error("DOMException")], "DOMException"],
    ["a code", [error("Error", "ENOSPC")], "Error ENOSPC"],
    [
      "a cause",
      [error("Error"), error("SQLiteError", "SQLITE_FULL")],
      "Error, caused by SQLiteError SQLITE_FULL",
    ],
    ["no error", [], "unknown"],
    [
      "a name of 60 letters",
      [error(`${"a".repeat(55)}Error`)],
      `${"a".repeat(55)}Error`,
    ],
    ["a name of 61 letters", [error(`${"a".repeat(56)}Error`)], "Error"],
    ["a name with a path", [error("/Users/me Error")], "Error"],
    ["a name of another ending", [error("SECRET")], "Error"],
    ["a number as the code", [error("Error", 20)], "Error"],
  ])("makes the kind of %s", (_case, errors, kind) => {
    expect(exceptionKind(errors)).toBe(kind);
  });

  test("keeps three errors at most", () => {
    const errors = ["AError", "BError", "CError", "DError"].map((name) =>
      error(name),
    );

    expect(exceptionKind(errors)).toBe(
      "AError, caused by BError, caused by CError",
    );
  });
});

describe("isInternalErrorKind", () => {
  test.each([
    ...RETURNED_FAILURES,
    "other",
    "unknown",
    "TypeError",
    "Error ENOSPC",
    "Error, caused by SQLiteError SQLITE_FULL",
    "Error, caused by Error, caused by Error",
  ])("accepts %s", (kind) => {
    expect(isInternalErrorKind(kind)).toBe(true);
  });

  test.each([
    "",
    "gh_other",
    "SECRET title",
    "Error SECRET title",
    "Error ENOSPC SECRET",
    "UNIQUE constraint failed: runs.id",
    "Error, caused by SECRET title",
    "Error, caused by Error, caused by Error, caused by Error",
  ])("refuses %p", (kind) => {
    expect(isInternalErrorKind(kind)).toBe(false);
  });
});

describe("isInternalErrorSource", () => {
  test.each([
    ["github", true],
    ["acme/blog", false],
  ])("answers for %s", (source, known) => {
    expect(isInternalErrorSource(source)).toBe(known);
  });
});

describe("internalErrorBucket", () => {
  // 日本時間の12月25日が終わる直前と、26日の始まり。
  test.each([
    ["2026-12-25T14:59:59.999Z", "2026-12-25T14:00:00.000Z"],
    ["2026-12-25T15:00:00.000Z", "2026-12-25T15:00:00.000Z"],
  ])("puts %s in the hour from %s", (at, start) => {
    expect(internalErrorBucket(Date.parse(at))).toBe(Date.parse(start));
  });
});
