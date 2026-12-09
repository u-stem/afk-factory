import { describe, expect, test } from "bun:test";

import {
  COMMENT_INTAKE_NOTICES,
  commentIntakeNotice,
  hasGithubEntry,
  waitsForAutoRun,
} from "@/shared/request-entry-text";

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
