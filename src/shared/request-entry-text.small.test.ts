import { describe, expect, test } from "bun:test";

import {
  COMMENT_INTAKE_NOTICES,
  commentIntakeNotice,
  entryLocation,
  hasGithubEntry,
  waitsForAutoRun,
} from "@/shared/request-entry-text";

function place(overrides: {
  path?: string | null;
  line?: number | null;
  originalLine?: number | null;
  startLine?: number | null;
}) {
  return {
    path: "src/a.ts",
    line: 12,
    originalLine: 10,
    startLine: null,
    ...overrides,
  };
}

describe("entryLocation", () => {
  test("writes the file and the line", () => {
    expect(entryLocation(place({}))).toBe("src/a.ts:12");
  });

  test("writes the range of a comment on several lines", () => {
    expect(entryLocation(place({ startLine: 9 }))).toBe("src/a.ts:9-12");
  });

  test("writes the line once when the range is one line", () => {
    expect(entryLocation(place({ startLine: 12 }))).toBe("src/a.ts:12");
  });

  test("writes the line at the time of the comment when the line is gone", () => {
    expect(entryLocation(place({ line: null }))).toBe("src/a.ts:10");
  });

  test("writes only the file when the comment has no line", () => {
    expect(entryLocation(place({ line: null, originalLine: null }))).toBe(
      "src/a.ts",
    );
  });

  test("has no place for a comment without a file", () => {
    expect(entryLocation(place({ path: null }))).toBeUndefined();
  });
});

describe("hasGithubEntry", () => {
  test("is false for entries that were typed", () => {
    expect(hasGithubEntry([{ github: null }, { github: null }])).toBe(false);
  });

  test("is true when one entry came from GitHub", () => {
    expect(hasGithubEntry([{ github: null }, { github: {} }])).toBe(true);
  });

  test("is false for no entries", () => {
    expect(hasGithubEntry([])).toBe(false);
  });
});

describe("waitsForAutoRun", () => {
  test("is true for comments only while auto run is off", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], false)).toBe(true);
  });

  test("is false for comments only while auto run is on", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], true)).toBe(false);
  });

  test("is false when auto run is not known", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], undefined)).toBe(false);
  });

  test("is false when a typed entry is among the comments", () => {
    expect(
      waitsForAutoRun([{ kind: "issue_comment" }, { kind: "screen" }], false),
    ).toBe(false);
  });
});

describe("commentIntakeNotice", () => {
  test.each(["paused_limit", "paused_head", "paused_overflow"] as const)(
    "tells why the receipt stopped (%s)",
    (state) => {
      expect(commentIntakeNotice(state)).toBe(COMMENT_INTAKE_NOTICES[state]);
    },
  );

  test.each(["active", null, undefined] as const)(
    "tells nothing for %s",
    (state) => {
      expect(commentIntakeNotice(state)).toBeUndefined();
    },
  );
});
