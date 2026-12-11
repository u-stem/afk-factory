import { describe, expect, test } from "bun:test";

import {
  locksQuestion,
  questionLockedNote,
} from "@/client/features/work-items/lib/question-lock";

describe("locksQuestion", () => {
  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "done",
    "failed",
    "canceled",
  ] as const)("always locks a review (%s)", (status) => {
    expect(locksQuestion("review", status)).toBe(true);
  });

  test.each(["reported", "done"] as const)(
    "locks an investigation once it has a result (%s)",
    (status) => {
      expect(locksQuestion("investigation", status)).toBe(true);
    },
  );

  test.each(["todo", "on_hold", "running", "failed", "canceled"] as const)(
    "does not lock an investigation without a result (%s)",
    (status) => {
      expect(locksQuestion("investigation", status)).toBe(false);
    },
  );

  test.each(["feature", "bug", "chore", "setup"])(
    "does not lock a %s",
    (kind) => {
      expect(locksQuestion(kind, "reported")).toBe(false);
    },
  );
});

describe("questionLockedNote", () => {
  test("says that the factory decides the title of a review", () => {
    expect(questionLockedNote("review")).toContain("ファクトリーが決める");
  });

  test("says that the result is out for an investigation", () => {
    expect(questionLockedNote("investigation")).toContain("結果が出た");
  });
});
