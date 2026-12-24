import { describe, expect, test } from "bun:test";

import {
  conflictAwaitsReview,
  conflictNeedsPerson,
} from "@/server/application/conflict-review-wait";
import type { StartBlocks } from "@/server/application/start-blocks";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

type Facts = {
  readonly conflicting?: boolean;
  readonly marked?: boolean;
  readonly idle?: "auto_run_off" | "usage_limited" | "usage_threshold";
  readonly block?: ReturnType<StartBlocks["get"]>;
  readonly queued?: ChangeRequest;
  readonly settings?: {
    readonly reviewFindingFix?: boolean;
    readonly pullRequestReview?: boolean;
  };
  readonly label?: "present" | "gone";
};

function queuedWith(...kinds: ChangeRequestEntryKind[]): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "item-1",
    originRunId: "run-1",
    entries: kinds.map((kind, index) => ({
      id: `entry-${index}`,
      kind,
      github: null,
      body: "Fix it.",
      reply: null,
    })),
    requestedAt: new Date(0),
    runId: null,
    withdrawnAt: null,
  };
}

function answerOf<T>(
  ask: (...args: Parameters<typeof conflictNeedsPerson>) => T,
  {
    conflicting = true,
    marked = true,
    idle,
    block,
    queued,
    settings,
    label = "present",
  }: Facts,
): T {
  return ask(
    {
      conflicts: {
        has: (id) => conflicting && id === "run-1",
        awaitsReview: (id) => marked && id === "run-1",
      },
      changeRequests: {
        findQueued: (id) => (id === "item-1" ? queued : undefined),
      },
      settings: {
        get: () => ({
          ...DEFAULT_FACTORY_SETTINGS,
          reviewFindingFix: true,
          pullRequestReview: true,
          ...settings,
        }),
      },
      findingHolds: {
        labelOf: (id) => (id === "request-1" ? label : undefined),
      },
      blocks: { get: (id) => (id === "item-1" ? block : undefined) },
      automatedIdle: () => idle,
    },
    "item-1",
    "run-1",
  );
}

function awaits(facts: Facts): boolean {
  return answerOf(conflictAwaitsReview, facts);
}

function needsPerson(facts: Facts): boolean {
  return answerOf(conflictNeedsPerson, facts);
}

const STOPS: [string, Facts][] = [
  ["auto run is off", { idle: "auto_run_off" }],
  ["the usage is above the threshold", { idle: "usage_threshold" }],
  ["the usage limit holds", { idle: "usage_limited" }],
  [
    "the repository cannot be used",
    { block: { reason: "no_push", repository: "acme/web" } },
  ],
];

describe("conflictAwaitsReview", () => {
  test("is true while the review is all that the resolution waits for", () => {
    expect(awaits({})).toBe(true);
  });

  test.each<[string, Facts]>([
    ["the mark is missing", { marked: false }],
    ...STOPS,
  ])("is false when %s", (_case, facts) => {
    expect(awaits(facts)).toBe(false);
  });

  describe("while the automatic resolution is queued", () => {
    const RESOLUTION = queuedWith("auto_conflict");

    // 並んだ後は、PR の取り込みが印を付けない。
    test("is true without the mark, because the resolution will start", () => {
      expect(awaits({ marked: false, queued: RESOLUTION })).toBe(true);
    });

    test.each<[string, Facts]>(STOPS)("is false when %s", (_case, facts) => {
      expect(awaits({ ...facts, marked: false, queued: RESOLUTION })).toBe(
        false,
      );
    });

    test("is false for the request of a pull request that was closed", () => {
      expect(
        awaits({
          marked: false,
          queued: { ...RESOLUTION, originRunId: "run-old" },
        }),
      ).toBe(false);
    });
  });

  test.each([true, false])(
    "follows the mark (%p) while the resolution that a human asked for is queued",
    (marked) => {
      expect(awaits({ marked, queued: queuedWith("conflict") })).toBe(marked);
    },
  );

  describe("while the findings of the review are queued to be fixed", () => {
    const FINDINGS = queuedWith("review_finding");

    test("is true without the mark, because the fix will start", () => {
      expect(awaits({ marked: false, queued: FINDINGS })).toBe(true);
    });

    // 印は、次の PR の取り込みまで残る。残っていても、始まらない修正は待たない。
    test.each<[string, Facts]>([
      ...STOPS,
      ["the fix of findings is off", { settings: { reviewFindingFix: false } }],
      ["the review is off", { settings: { pullRequestReview: false } }],
      ["the label is gone", { label: "gone" }],
    ])("is false when %s", (_case, facts) => {
      expect(awaits({ ...facts, queued: FINDINGS })).toBe(false);
    });

    test("is false for the request of a pull request that was closed", () => {
      expect(
        awaits({
          marked: false,
          queued: { ...FINDINGS, originRunId: "run-old" },
        }),
      ).toBe(false);
    });

    test("is false for findings mixed with an entry of a human", () => {
      expect(
        awaits({
          marked: false,
          queued: queuedWith("review_finding", "screen"),
        }),
      ).toBe(false);
    });
  });
});

describe("conflictNeedsPerson", () => {
  test("is true when no resolution comes", () => {
    expect(needsPerson({ marked: false })).toBe(true);
  });

  test.each<[string, Facts]>([
    ["the pull request does not conflict", { conflicting: false }],
    ["the resolution waits for the review", { marked: true }],
    ["a resolution starts", { queued: queuedWith("conflict") }],
    [
      "the resolution that a person asked for ignores the usage",
      { queued: queuedWith("conflict"), idle: "usage_threshold" },
    ],
  ])("is false when %s", (_case, facts) => {
    expect(needsPerson({ marked: false, ...facts })).toBe(false);
  });

  test.each<[string, Facts]>(STOPS)(
    "is true for a queued automatic resolution when %s",
    (_case, facts) => {
      expect(
        needsPerson({
          ...facts,
          marked: false,
          queued: queuedWith("auto_conflict"),
        }),
      ).toBe(true);
    },
  );
});
