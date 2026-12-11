import { describe, expect, test } from "bun:test";

import type { ReadinessItem } from "@/shared/api-types";
import {
  READINESS_AGENT_NOTES,
  readinessItemText,
} from "@/shared/readiness-text";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

describe("readinessItemText", () => {
  test.each([
    ["no_product", { kind: "product", blocker: "no_product" }],
    ["no_repository", { kind: "repository", blocker: "no_repository" }],
    [
      "repository_not_chosen",
      { kind: "repository", blocker: "repository_not_chosen" },
    ],
  ] satisfies [keyof typeof START_BLOCKER_LABELS, ReadinessItem][])(
    "uses the text of the start blocker (%s)",
    (blocker, item) => {
      expect(readinessItemText(item)).toBe(START_BLOCKER_LABELS[blocker]);
    },
  );

  test("uses the text that the agent wrote", () => {
    expect(
      readinessItemText({ kind: "description", text: "完了の条件を書く" }),
    ).toBe("完了の条件を書く");
  });
});

describe("READINESS_AGENT_NOTES", () => {
  test("has no note when the agent judged", () => {
    expect(READINESS_AGENT_NOTES.judged).toBeNull();
  });

  test.each(["not_logged_in", "usage_limited", "timed_out", "failed"] as const)(
    "says that the text was not checked (%s)",
    (agent) => {
      expect(READINESS_AGENT_NOTES[agent]).toContain("確かめていません");
    },
  );
});
