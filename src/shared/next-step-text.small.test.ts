import { describe, expect, test } from "bun:test";

import {
  CHANGE_REQUEST_ENTRY_KINDS,
  isAutoConflictOnly,
  isFindingOnly,
} from "@/server/domain/change-request";
import {
  FINDINGS_NOT_ADDED_TEXT,
  incompleteReportText,
  MERGED_QUEUED_TEXT,
  type NextStepItem,
  type NextStepRun,
  nextStepText,
  NO_REREVIEW_AFTER_FIX_TEXT,
  relabelCountText,
} from "@/shared/next-step-text";

const SCREEN = { kind: "screen", finding: null };
const FINDING = { kind: "review_finding", finding: { title: "名前" } };
const AUTO_CONFLICT = { kind: "auto_conflict", finding: null };

function item(overrides: Partial<NextStepItem> = {}): NextStepItem {
  return {
    status: "in_review",
    changeRequest: null,
    review: { number: 30, status: "reported", findingCount: 0 },
    originItem: null,
    doneReason: null,
    ...overrides,
  };
}

function run(overrides: Partial<NextStepRun> = {}): NextStepRun {
  return {
    result: "succeeded",
    prNumber: 12,
    changeRequest: null,
    handoff: null,
    ...overrides,
  };
}

function queued(
  entries: NonNullable<NextStepItem["changeRequest"]>["entries"],
  willStart = true,
): NextStepItem["changeRequest"] {
  return { entries, willStart };
}

describe("nextStepText", () => {
  describe("an item that made the pull request", () => {
    test("says that a fix of only human requests runs no review after it", () => {
      expect(
        nextStepText(item({ changeRequest: queued([SCREEN]) }), [run()]),
      ).toBe(`修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`);
    });

    test("leaves out that the fix starts when the request does not start", () => {
      expect(
        nextStepText(item({ changeRequest: queued([SCREEN], false) }), [run()]),
      ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
    });

    test("says that the findings of the review are not added to a request with human entries", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([SCREEN]),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBe(
        `修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`,
      );
    });

    test.each([
      ["a human entry", SCREEN],
      ["a GitHub comment", { kind: "review_comment", finding: null }],
      ["a conflict resolution", { kind: "conflict", finding: null }],
    ] as const)(
      "says that the findings of the review are not added to a request that mixes findings and %s",
      (_, other) => {
        expect(
          nextStepText(
            item({
              changeRequest: queued([FINDING, other]),
              review: { number: 30, status: "reported", findingCount: 2 },
            }),
            [run()],
          ),
        ).toBe(`修正を始めます。${FINDINGS_NOT_ADDED_TEXT}`);
      },
    );

    describe("a queued request of only the resolution that the factory queued", () => {
      test.each([
        ["waits to start", { status: "todo", findingCount: null }, true],
        ["waits to start", { status: "todo", findingCount: null }, false],
        ["runs", { status: "running", findingCount: null }, true],
        ["runs", { status: "running", findingCount: null }, false],
        ["is paused", { status: "paused", findingCount: null }, true],
        ["is paused", { status: "paused", findingCount: null }, false],
        ["is on hold", { status: "on_hold", findingCount: null }, true],
        ["is on hold", { status: "on_hold", findingCount: null }, false],
        [
          "waits for input",
          { status: "awaiting_input", findingCount: null },
          true,
        ],
        [
          "waits for input",
          { status: "awaiting_input", findingCount: null },
          false,
        ],
        ["has failed", { status: "failed", findingCount: null }, true],
        ["has failed", { status: "failed", findingCount: null }, false],
        [
          "has findings that may be undecided",
          { status: "reported", findingCount: 2 },
          false,
        ],
        [
          "has an unknown count of findings that may be undecided",
          { status: "reported", findingCount: null },
          false,
        ],
        [
          "waits for the findings to be handed off",
          {
            status: "reported",
            findingCount: 2,
            findingFixWait: "handoff_pending",
          },
          false,
        ],
        [
          "waits for the review after an earlier fix",
          {
            status: "reported",
            findingCount: 2,
            findingFixWait: "rereview_pending",
          },
          true,
        ],
      ] as const)(
        "says nothing while the review %s (%o, will start: %p)",
        (_, review, willStart) => {
          expect(
            nextStepText(
              item({
                changeRequest: queued([AUTO_CONFLICT], willStart),
                review: { number: 30, ...review },
              }),
              [run()],
            ),
          ).toBeNull();
        },
      );

      test.each([
        ["has findings that are not handed off", "reported", 2, true],
        ["has no findings", "reported", 0, false],
        ["is done", "done", 2, false],
        ["is canceled", "canceled", null, false],
      ] as const)(
        "says that no review runs after it when the review %s",
        (_, status, findingCount, willStart) => {
          expect(
            nextStepText(
              item({
                changeRequest: queued([AUTO_CONFLICT], willStart),
                review: { number: 30, status, findingCount },
              }),
              [run()],
            ),
          ).toBe(
            `${willStart ? "修正を始めます。" : ""}${NO_REREVIEW_AFTER_FIX_TEXT}`,
          );
        },
      );

      test("says that no review runs after it once the resolution runs", () => {
        expect(
          nextStepText(
            item({
              status: "running",
              review: { number: 30, status: "reported", findingCount: 2 },
            }),
            [
              run({
                result: "running",
                changeRequest: { entries: [AUTO_CONFLICT] },
              }),
            ],
          ),
        ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
      });
    });

    test.each(CHANGE_REQUEST_ENTRY_KINDS)(
      "agrees with the server on whether a request of only %s may be replaced by the findings",
      (kind) => {
        const entry = kind === FINDING.kind ? FINDING : { kind, finding: null };
        const text = nextStepText(
          item({
            changeRequest: queued([entry]),
            review: { number: 30, status: "running", findingCount: null },
          }),
          [run()],
        );

        // 指摘だけの依頼は、差し替えによらず、再レビューの文を出さない。
        expect(text === null).toBe(
          isAutoConflictOnly([{ kind }]) || isFindingOnly([{ kind }]),
        );
      },
    );

    test("says that the findings are not added when a GitHub comment is queued with the resolution of the factory", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([
              AUTO_CONFLICT,
              { kind: "review_comment", finding: null },
            ]),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBe(
        `修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`,
      );
    });

    test.each(CHANGE_REQUEST_ENTRY_KINDS)(
      "agrees with the server on whether a request of only %s keeps the findings waiting",
      (kind) => {
        const entry = kind === FINDING.kind ? FINDING : { kind, finding: null };
        const text = nextStepText(
          item({
            changeRequest: queued([entry]),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run()],
        );

        expect(text?.includes(FINDINGS_NOT_ADDED_TEXT) ?? false).toBe(
          !isFindingOnly([{ kind }]) && !isAutoConflictOnly([{ kind }]),
        );
      },
    );

    test("says that the findings are not added to a queued request while a fix of only human requests runs", () => {
      expect(
        nextStepText(
          item({
            status: "running",
            changeRequest: queued([FINDING, SCREEN], false),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run({ result: "running", changeRequest: { entries: [SCREEN] } })],
        ),
      ).toBe(`${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`);
    });

    test("says that the findings are not added to a mixed request that does not start", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([FINDING, SCREEN], false),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBe(FINDINGS_NOT_ADDED_TEXT);
    });

    test("says nothing for a mixed request when the review is not waiting", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([FINDING, SCREEN]),
            review: { number: 30, status: "done", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBeNull();
    });

    test("says nothing for a request of only findings while the review waits", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([FINDING]),
            review: { number: 30, status: "reported", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBeNull();
    });

    test("does not speak of waiting findings when the review is not waiting", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([SCREEN]),
            review: { number: 30, status: "done", findingCount: 2 },
          }),
          [run()],
        ),
      ).toBe(`修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`);
    });

    test("does not speak of waiting findings when the count of findings is not known", () => {
      expect(
        nextStepText(
          item({
            changeRequest: queued([SCREEN]),
            review: { number: 30, status: "reported", findingCount: null },
          }),
          [run()],
        ),
      ).toBe(`修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`);
    });

    test("says that a running fix of only human requests runs no review after it", () => {
      expect(
        nextStepText(item({ status: "running" }), [
          run({
            result: "running",
            changeRequest: { entries: [SCREEN] },
          }),
          run(),
        ]),
      ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
    });

    test("says that a paused fix of only human requests runs no review after it", () => {
      expect(
        nextStepText(item({ status: "paused" }), [
          run({
            result: "paused",
            changeRequest: { entries: [SCREEN] },
          }),
        ]),
      ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
    });

    test("says nothing for a paused item whose run is not paused", () => {
      expect(
        nextStepText(item({ status: "paused" }), [
          run({ result: "running", changeRequest: { entries: [SCREEN] } }),
        ]),
      ).toBeNull();
    });

    test.each([
      ["a request that carries findings", { changeRequest: queued([FINDING]) }],
      [
        "a request on a pull request that the factory did not review",
        { changeRequest: queued([SCREEN]), review: null },
      ],
      ["no request", {}],
    ] as const)("says nothing for %s", (_, overrides) => {
      expect(nextStepText(item(overrides), [run()])).toBeNull();
    });

    test("says nothing for a running fix that carries findings", () => {
      expect(
        nextStepText(item({ status: "running" }), [
          run({
            result: "running",
            changeRequest: { entries: [SCREEN, FINDING] },
          }),
        ]),
      ).toBeNull();
    });

    test("says nothing for a running run that is not a fix", () => {
      expect(
        nextStepText(item({ status: "running" }), [run({ result: "running" })]),
      ).toBeNull();
    });

    test.each(["merge_checking", "done"] as const)(
      "says that a request left on a merged pull request does not start when the item is %s",
      (status) => {
        expect(
          nextStepText(
            item({ status, changeRequest: queued([FINDING], false) }),
            [run()],
          ),
        ).toBe(MERGED_QUEUED_TEXT);
      },
    );

    test("says that a request left on a merged pull request does not start when the factory did not review it", () => {
      expect(
        nextStepText(
          item({
            status: "done",
            review: null,
            changeRequest: queued([SCREEN], false),
          }),
          [run()],
        ),
      ).toBe(MERGED_QUEUED_TEXT);
    });

    test("does not call an item merged when it was done for another reason", () => {
      expect(
        nextStepText(
          item({
            status: "done",
            doneReason: "no_change_needed",
            review: null,
            changeRequest: queued([SCREEN], false),
          }),
          [run()],
        ),
      ).toBeNull();
    });

    test("does not call an item merged when only an older run has a pull request", () => {
      expect(
        nextStepText(
          item({
            status: "done",
            review: null,
            changeRequest: queued([SCREEN], false),
          }),
          [run({ prNumber: null }), run()],
        ),
      ).toBeNull();
    });

    test("does not call an item done without a pull request merged", () => {
      expect(
        nextStepText(
          item({
            status: "done",
            changeRequest: queued([FINDING], false),
          }),
          [run({ prNumber: null })],
        ),
      ).toBeNull();
    });
  });

  describe("a review of a pull request that the factory made", () => {
    const REVIEW = item({ review: null, originItem: { number: 18 } });

    test("says that a relabel counts as a new first review while it waits", () => {
      expect(
        nextStepText(
          { ...REVIEW, status: "todo", rereviewPending: "relabel" },
          [run()],
        ),
      ).toBe(relabelCountText(18));
    });

    test("says that a kept relabel counts as a new first review", () => {
      expect(
        nextStepText({ ...REVIEW, status: "reported", relabelKept: true }, [
          run({ handoff: { outcome: "incomplete_report", findingCount: 2 } }),
        ]),
      ).toBe(relabelCountText(18));
    });

    test("says nothing of a kept relabel while the findings wait for a fix", () => {
      expect(
        nextStepText(
          {
            ...REVIEW,
            status: "reported",
            relabelKept: true,
            findingFixWait: "fix_running",
          },
          [run({ handoff: { outcome: "handed_off", findingCount: 2 } })],
        ),
      ).toBeNull();
    });

    test("says that a relabel waiting to start counts as a new first review whatever the wait of findings is", () => {
      expect(
        nextStepText(
          {
            ...REVIEW,
            status: "todo",
            rereviewPending: "relabel",
            findingFixWait: null,
          },
          [run()],
        ),
      ).toBe(relabelCountText(18));
    });

    test("says that findings of a review that did not finish are not handed off", () => {
      expect(
        nextStepText({ ...REVIEW, status: "reported" }, [
          run({ handoff: { outcome: "incomplete_report", findingCount: 2 } }),
        ]),
      ).toBe(incompleteReportText(18));
    });

    test.each([
      ["a review that handed off", "handed_off", 2],
      ["an unfinished review with no findings", "incomplete_report", 0],
    ] as const)("says nothing for %s", (_, outcome, findingCount) => {
      expect(
        nextStepText({ ...REVIEW, status: "reported" }, [
          run({ handoff: { outcome, findingCount } }),
        ]),
      ).toBeNull();
    });

    test("says nothing for a review that waits for a reply", () => {
      expect(
        nextStepText({ ...REVIEW, status: "todo", rereviewPending: "reply" }, [
          run(),
        ]),
      ).toBeNull();
    });

    test("says nothing for a review without runs", () => {
      expect(nextStepText({ ...REVIEW, status: "reported" }, [])).toBeNull();
    });
  });

  test("puts the number of the origin item in the sentences", () => {
    expect(relabelCountText(18)).toContain("#18");
    expect(incompleteReportText(18)).toContain("#18");
  });
});
