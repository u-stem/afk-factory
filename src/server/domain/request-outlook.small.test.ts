import { describe, expect, test } from "bun:test";

import {
  CHANGE_REQUEST_ENTRY_KINDS,
  type ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import {
  FINDING_FIX_WAITS,
  type FindingFixWait,
} from "@/server/domain/finding-fix-status";
import {
  findingsMayReplace,
  isPullRequestMerged,
  reviewMayRunAfterFix,
} from "@/server/domain/request-outlook";
import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const entriesOf = (...kinds: readonly ChangeRequestEntryKind[]) =>
  kinds.map((kind) => ({ kind }));

const review = (
  status: WorkItemStatus,
  findingFixWait: FindingFixWait | null = null,
  relabelKept = false,
) => ({ status, findingFixWait, relabelKept });

const MAY_START: readonly WorkItemStatus[] = [
  "todo",
  "on_hold",
  "paused",
  "awaiting_input",
  "failed",
];

describe("reviewMayRunAfterFix", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "tells by the kind whether a review can follow a fix of only %s after a finished review",
    (kind) => {
      expect(reviewMayRunAfterFix(entriesOf(kind), review("reported"))).toBe(
        kind === "review_finding",
      );
    },
  );

  test("tells that a review can follow a fix that mixes findings and a typed entry", () => {
    expect(
      reviewMayRunAfterFix(
        entriesOf("screen", "review_finding"),
        review("reported"),
      ),
    ).toBe(true);
  });

  test.each(WORK_ITEM_STATUSES)(
    "tells by the status of the review (%s) whether it can start after a fix of a human and of the factory",
    (status) => {
      const expected = MAY_START.includes(status);

      expect([
        reviewMayRunAfterFix(entriesOf("screen"), review(status)),
        reviewMayRunAfterFix(entriesOf("auto_conflict"), review(status)),
      ]).toEqual([expected, expected]);
    },
  );

  test.each<[string, readonly ChangeRequestEntryKind[], boolean]>([
    ["the resolution of the factory", ["auto_conflict"], true],
    ["a resolution that a human asked for", ["conflict"], true],
    ["a typed entry", ["screen"], false],
    ["a resolution with a typed entry", ["conflict", "screen"], false],
  ])(
    "tells whether the re-review that an earlier fix waits for can follow %s",
    (_case, kinds, expected) => {
      expect(
        reviewMayRunAfterFix(
          entriesOf(...kinds),
          review("reported", "rereview_pending"),
        ),
      ).toBe(expected);
    },
  );

  // 解消の push で先頭が動くと、まだ渡していない指摘は渡らず、再レビューも始まらない。
  test.each(FINDING_FIX_WAITS)(
    "tells whether a re-review can follow a resolution while the review waits (%s)",
    (wait) => {
      expect(
        reviewMayRunAfterFix(entriesOf("conflict"), review("reported", wait)),
      ).toBe(wait !== "handoff_pending");
    },
  );

  test("tells that a review follows any fix while a re-label is kept", () => {
    const relabeled = review("reported", null, true);

    expect(
      [entriesOf("screen"), entriesOf("auto_conflict")].map((entries) =>
        reviewMayRunAfterFix(entries, relabeled),
      ),
    ).toEqual([true, true]);
  });

  test("tells that no review follows on a pull request without one", () => {
    expect(reviewMayRunAfterFix(entriesOf("screen"), null)).toBe(false);
  });
});

describe("findingsMayReplace", () => {
  test("tells that the review of a kept re-label can replace the resolution of the factory", () => {
    expect(
      findingsMayReplace(
        entriesOf("auto_conflict"),
        review("reported", null, true),
        false,
      ),
    ).toBe(true);
  });

  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "tells by the kind whether a request of only %s can become findings while the review runs",
    (kind) => {
      expect(findingsMayReplace(entriesOf(kind), review("running"), true)).toBe(
        kind === "auto_conflict" || kind === "auto_ci",
      );
    },
  );

  test.each(WORK_ITEM_STATUSES)(
    "tells by the status of the review (%s) for the resolution of the factory",
    (status) => {
      expect(
        findingsMayReplace(entriesOf("auto_conflict"), review(status), false),
      ).toBe(status === "running" || MAY_START.includes(status));
    },
  );

  test.each<[string, FindingFixWait | null, boolean, boolean]>([
    ["is undecided", null, true, true],
    ["waits for a re-review", "rereview_pending", false, true],
    ["waits for the hand-off", "handoff_pending", false, true],
    ["is settled", null, false, false],
  ])(
    "tells for a reported review whose hand-off %s",
    (_case, wait, undecided, expected) => {
      expect(
        findingsMayReplace(
          entriesOf("auto_conflict"),
          review("reported", wait),
          undecided,
        ),
      ).toBe(expected);
    },
  );

  test("tells that nothing replaces a request on a pull request without a review", () => {
    expect(findingsMayReplace(entriesOf("auto_conflict"), null, false)).toBe(
      false,
    );
  });
});

describe("isPullRequestMerged", () => {
  test.each<[string, Parameters<typeof isPullRequestMerged>[0], boolean]>([
    [
      "an item that waits for the CI of the merge",
      { status: "merge_checking", doneReason: null, latestPrNumber: 12 },
      true,
    ],
    [
      "a done item with a pull request",
      { status: "done", doneReason: null, latestPrNumber: 12 },
      true,
    ],
    [
      "a done item whose result was confirmed over MCP",
      {
        status: "done",
        doneReason: "confirmed_over_mcp",
        latestPrNumber: 12,
      },
      true,
    ],
    [
      "an item that is done for another reason",
      { status: "done", doneReason: "no_change_needed", latestPrNumber: 12 },
      false,
    ],
    [
      "a done item whose latest run has no pull request",
      { status: "done", doneReason: null, latestPrNumber: null },
      false,
    ],
    [
      "an item in review",
      { status: "in_review", doneReason: null, latestPrNumber: 12 },
      false,
    ],
  ])("answers for %s", (_case, item, expected) => {
    expect(isPullRequestMerged(item)).toBe(expected);
  });
});
