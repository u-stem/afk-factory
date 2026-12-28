import { describe, expect, test } from "bun:test";

import {
  continuationBlocksOf,
  type ContinuationWait,
  continuationWaitOf,
} from "@/server/application/continuation-wait";
import type { FactoryStop } from "@/server/application/factory-stops";
import { createStartBlocks } from "@/server/application/start-blocks";

type Item = Parameters<typeof continuationWaitOf>[0];

const ANSWERED: Item = {
  status: "awaiting_input",
  inputState: "queued",
  run: { resumeRequestedAt: null },
};
const RESUMED: Item = {
  status: "paused",
  inputState: null,
  run: { resumeRequestedAt: new Date("2026-12-10T09:00:00.000Z") },
};

describe("continuationWaitOf", () => {
  describe.each([
    ["an answered stop", ANSWERED],
    ["a pause that a person resumed or approved", RESUMED],
  ])("for %s", (_case, item) => {
    test.each<[string, readonly FactoryStop[], ContinuationWait | null]>([
      ["the usage limit", ["usage_limited"], "usage_limited"],
      ["the preparation of an update", ["held"], "held"],
      ["an update that waits", ["update_pending"], "update_pending"],
      ["a slot only", ["busy"], null],
      ["nothing", [], null],
      ["an update and a slot", ["update_pending", "busy"], "update_pending"],
      ["the first of the reasons", ["usage_limited", "held"], "usage_limited"],
      [
        "nothing that stops only the work nobody asked for",
        ["usage_threshold", "auto_run_off"],
        null,
      ],
    ])("tells %s", (_reason, stops, expected) => {
      expect(continuationWaitOf(item, () => stops)).toBe(expected);
    });

    test("asks for the reasons that stop the work a person asked for", () => {
      const asked: boolean[] = [];

      continuationWaitOf(item, (humanWork) => {
        asked.push(humanWork);
        return [];
      });

      expect(asked).toEqual([true]);
    });
  });

  test.each<[string, Item]>([
    ["a stop that nobody answered", { ...ANSWERED, inputState: "unanswered" }],
    ["a stop that is not open", { ...ANSWERED, inputState: null }],
    [
      "a pause before the resume",
      { ...RESUMED, run: { resumeRequestedAt: null } },
    ],
    ["a pause without a run", { ...RESUMED, run: null }],
    ["a running item that was resumed", { ...RESUMED, status: "running" }],
  ])("does not read the reasons for %s", (_case, item) => {
    let reads = 0;

    const wait = continuationWaitOf(item, () => {
      reads += 1;
      return ["held"];
    });

    expect([wait, reads]).toEqual([null, 0]);
  });
});

describe("continuationBlocksOf", () => {
  // 重なりの印と、渡した確かめの印を持つタスクの、出す理由。
  function reasonOf(
    check: "no_push" | "missing_config" | null,
    wait: ContinuationWait | null,
  ) {
    const blocks = createStartBlocks();
    if (check !== null) {
      blocks.set("id-1", { reason: check, repository: "acme/web" });
    }
    blocks.setWait("id-1", "repository_busy");
    return continuationBlocksOf(blocks, wait).reasonOf("id-1");
  }

  test("tells the repository that a person must fix before the overlap while the factory holds", () => {
    expect(reasonOf("no_push", "update_pending")).toBe("no_push");
  });

  test("tells the overlap when the factory does not hold", () => {
    expect(reasonOf("no_push", null)).toBe("repository_busy");
  });

  test.each([null, "missing_config"] as const)(
    "keeps the overlap when no mark stops the continuation (%s)",
    (check) => {
      expect(reasonOf(check, "held")).toBe("repository_busy");
    },
  );
});
