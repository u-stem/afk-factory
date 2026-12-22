import { describe, expect, test } from "bun:test";

import { conflictAwaitsReview } from "@/server/application/conflict-review-wait";
import type { StartBlocks } from "@/server/application/start-blocks";

type Facts = {
  readonly marked?: boolean;
  readonly idle?: "auto_run_off" | "usage_limited" | "usage_threshold";
  readonly block?: ReturnType<StartBlocks["get"]>;
};

function awaits({ marked = true, idle, block }: Facts) {
  return conflictAwaitsReview(
    {
      conflicts: { awaitsReview: (id) => marked && id === "run-1" },
      blocks: { get: (id) => (id === "item-1" ? block : undefined) },
      automatedIdle: () => idle,
    },
    "item-1",
    "run-1",
  );
}

describe("conflictAwaitsReview", () => {
  test("is true while the review is all that the resolution waits for", () => {
    expect(awaits({})).toBe(true);
  });

  test.each<[string, Facts]>([
    ["the mark is missing", { marked: false }],
    ["auto run is off", { idle: "auto_run_off" }],
    ["the usage is above the threshold", { idle: "usage_threshold" }],
    ["the usage limit holds", { idle: "usage_limited" }],
    [
      "the repository cannot be used",
      { block: { reason: "no_push", repository: "acme/web" } },
    ],
  ])("is false when %s", (_case, facts) => {
    expect(awaits(facts)).toBe(false);
  });
});
