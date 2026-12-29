import { describe, expect, test } from "bun:test";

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

type Request = NonNullable<NextStepItem["changeRequest"]>;
type Outlook = NonNullable<Request["outlook"]>;

function item(overrides: Partial<NextStepItem> = {}): NextStepItem {
  return {
    status: "in_review",
    changeRequest: null,
    runningFix: null,
    review: { number: 30 },
    originItem: null,
    ...overrides,
  };
}

function run(overrides: Partial<NextStepRun> = {}): NextStepRun {
  return { handoff: null, ...overrides };
}

// サーバーの答えを持つ、並んでいる依頼。省いた答えは、人の依頼だけの修正で、後にレビューが始まらないときのものである。
function queued(
  outlook: Partial<Outlook> = {},
  request: Partial<Request> = {},
): Request {
  return {
    willStart: true,
    wait: null,
    outlook: {
      neverStarts: false,
      mayBecomeFindings: false,
      keepsFindingsWaiting: false,
      reviewMayFollow: false,
      ...outlook,
    },
    ...request,
  };
}

describe("nextStepText", () => {
  describe("an item that made the pull request", () => {
    test.each<[string, Partial<Outlook>, string | null]>([
      [
        "no review follows",
        {},
        `修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`,
      ],
      [
        "no review follows and the findings wait",
        { keepsFindingsWaiting: true },
        `修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`,
      ],
      [
        "a review may follow and the findings wait",
        { reviewMayFollow: true, keepsFindingsWaiting: true },
        `修正を始めます。${FINDINGS_NOT_ADDED_TEXT}`,
      ],
      ["a review may follow", { reviewMayFollow: true }, null],
      ["the request may become findings", { mayBecomeFindings: true }, null],
    ])("tells of a queued request when %s", (_case, outlook, expected) => {
      expect(nextStepText(item({ changeRequest: queued(outlook) }), [])).toBe(
        expected,
      );
    });

    test.each<[string, Partial<Request>]>([
      ["does not start", { willStart: false }],
      // 人が頼んだ依頼は、利用の上限で止まっていても、`willStart` は真である。
      ["is stopped by something", { wait: { cause: "usage_limited" } }],
    ])(
      "leaves out that the fix starts when the request %s",
      (_case, request) => {
        expect(
          nextStepText(item({ changeRequest: queued({}, request) }), []),
        ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
      },
    );

    test.each([
      ["held", "更新の準備のためまだ始めません。終わると始めます"],
      [
        "update_pending",
        "新しいバージョンへの更新を待っているためまだ始めません。更新が終わると始めます",
      ],
    ] as const)(
      "says that the fix waits for the update instead of that it starts (%s)",
      (cause, text) => {
        const changeRequest = queued({}, { wait: { cause } });

        expect(nextStepText(item({ changeRequest }), [])).toBe(
          `${text}。${NO_REREVIEW_AFTER_FIX_TEXT}`,
        );
      },
    );

    test("says that no review runs after the fix that runs", () => {
      expect(
        nextStepText(
          item({ status: "running", runningFix: { reviewMayFollow: false } }),
          [],
        ),
      ).toBe(NO_REREVIEW_AFTER_FIX_TEXT);
    });

    test("does not say that no review runs after the fix that runs when one may follow", () => {
      expect(
        nextStepText(
          item({ status: "running", runningFix: { reviewMayFollow: true } }),
          [],
        ),
      ).toBeNull();
    });

    test("says that the findings are not added to a queued request while a fix runs", () => {
      expect(
        nextStepText(
          item({
            status: "running",
            runningFix: { reviewMayFollow: false },
            changeRequest: queued({
              keepsFindingsWaiting: true,
              reviewMayFollow: true,
            }),
          }),
          [],
        ),
      ).toBe(`${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`);
    });

    test("tells of the queued request while a fix runs that a review may follow", () => {
      expect(
        nextStepText(
          item({
            status: "running",
            runningFix: { reviewMayFollow: true },
            changeRequest: queued({
              keepsFindingsWaiting: true,
              reviewMayFollow: true,
            }),
          }),
          [],
        ),
      ).toBe(`修正を始めます。${FINDINGS_NOT_ADDED_TEXT}`);
    });

    test.each<[string, NextStepItem["review"]]>([
      ["reviewed", { number: 30 }],
      ["did not review", null],
    ])(
      "says that a request left on a merged pull request that the factory %s does not start",
      (_case, review) => {
        expect(
          nextStepText(
            item({
              status: "done",
              review,
              changeRequest: queued({ neverStarts: true }),
            }),
            [],
          ),
        ).toBe(MERGED_QUEUED_TEXT);
      },
    );

    test.each<[string, Partial<NextStepItem>]>([
      [
        "a request on a pull request that the factory did not review",
        { changeRequest: queued(), review: null },
      ],
      ["no request", {}],
      // 答えの欄を持たない古いサーバーでは、推し量らない。
      [
        "a request of an old server that does not answer",
        {
          status: "done",
          changeRequest: { willStart: true },
          runningFix: undefined,
        },
      ],
    ])("says nothing for %s", (_case, overrides) => {
      expect(nextStepText(item(overrides), [run()])).toBeNull();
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
    expect(relabelCountText(18)).toContain("AFK-18");
    expect(incompleteReportText(18)).toContain("AFK-18");
  });
});
