import { describe, expect, test } from "bun:test";

import { preReviewPrompt } from "@/server/application/run-work-item-pre-review-prompts";
import { reviewExecutePrompt } from "@/server/application/run-work-item-review-prompts";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";
import { createReadAuditor } from "@/server/infrastructure/agent/read-audit";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

import {
  isReviewPrompt,
  isReviewReportSchema,
  isReviewTriageSchema,
  nextSession,
  reviewReadEvents,
  reviewTitleOf,
} from "./fake-claude";
import {
  REVIEW_ITEM_TITLES,
  reviewOutputFor,
  reviewTriageFor,
} from "./review-fixtures";

// 同梱の手法のファイル。差し替えがない実行と同じものを渡す。
const METHODS = FACTORY_STAGE.methods ?? [];

describe("isReviewPrompt", () => {
  test("takes the prompt that asks to read a pull request", () => {
    expect(isReviewPrompt("次の作業項目は、PR #31 のレビューです。読む")).toBe(
      true,
    );
  });

  test("takes the prompt that asks to run the code", () => {
    expect(
      isReviewPrompt("コードを動かして、読んで見つけた点を確かめてください。"),
    ).toBe(true);
  });

  test.each([
    { hasSetup: true, checks: [] },
    { hasSetup: false, checks: [] },
    { hasSetup: true, checks: [{ name: "test", run: "bun test" }] },
  ])(
    "takes the real prompt that asks to run the code (%p)",
    ({ hasSetup, checks }) => {
      expect(
        isReviewPrompt(
          reviewExecutePrompt(
            {
              hasSetup,
              previousHeadSha: null,
              checks,
              ci: { kind: "none" },
              report: {
                previousFindings: null,
                aspects: ["acceptance", "impact"],
              },
            },
            () => "n1",
          ),
        ),
      ).toBe(true);
    },
  );

  test.each([[[]], [["The cart shows the stock."]]])(
    "takes the real prompt that asks to read the change before a pull request (%p)",
    (criteria) => {
      expect(
        isReviewPrompt(
          preReviewPrompt(
            {
              methods: METHODS,
              item: { title: "Show the stock", description: "Details" },
              patchPath: "/work/change.patch",
              aspects: ["acceptance", "impact"],
              headSha: "a".repeat(40),
              criteria,
            },
            () => "n1",
          ),
        ),
      ).toBe(true);
    },
  );

  test("leaves the prompt of an implementation", () => {
    expect(isReviewPrompt("次の作業項目を実装してください。")).toBe(false);
  });
});

describe("reviewTitleOf", () => {
  test("names the item of the pull request that the prompt points at", () => {
    expect(reviewTitleOf("次の作業項目は、PR #1 のレビューです。読む")).toBe(
      REVIEW_ITEM_TITLES.findings,
    );
  });

  test.each([
    ["readOnly", 12],
    ["waiting", 13],
    ["held", 14],
    ["off", 72],
  ] as const)("names the item of the fixture %s", (key, number) => {
    expect(
      reviewTitleOf(`次の作業項目は、PR #${number} のレビューです。読む`),
    ).toBe(REVIEW_ITEM_TITLES[key]);
  });

  test("has no title for a pull request that is not in the fixtures", () => {
    expect(reviewTitleOf("次の作業項目は、PR #999 のレビューです。")).toBe(
      null,
    );
  });

  test("has no title for a prompt that is not a review", () => {
    expect(reviewTitleOf("次の作業項目を実装してください。")).toBe(null);
  });
});

describe("nextSession", () => {
  test("names the item of the review, not the item that made the pull request", () => {
    expect(
      nextSession(undefined, {
        jsonSchema: null,
        resume: null,
        prompt:
          "次の作業項目は、PR #1 のレビューです。\n\n<work-item-title-n1>\nAdd search\n</work-item-title-n1>",
      }).title,
    ).toBe(REVIEW_ITEM_TITLES.findings);
  });
});

describe("the shapes of the answers", () => {
  test("takes the shape of the review report", () => {
    expect(
      isReviewReportSchema(
        JSON.stringify({ properties: { summary: {}, findings: {} } }),
      ),
    ).toBe(true);
  });

  test("does not take the shape of an investigation report", () => {
    expect(
      isReviewReportSchema(JSON.stringify({ properties: { conclusion: {} } })),
    ).toBe(false);
  });

  test("takes the shape of the decision to run the code", () => {
    expect(
      isReviewTriageSchema(
        JSON.stringify({ properties: { safeToExecute: {}, reason: {} } }),
      ),
    ).toBe(true);
  });
});

describe("reviewOutputFor", () => {
  test("writes a verdict for a finding that the reply settled, in a re-review after a reply, as the report prompt asks", () => {
    const report = REVIEW_REPORT_FORMAT.parse(
      reviewOutputFor(REVIEW_ITEM_TITLES.capped, true),
      {
        headSha: "a".repeat(40),
        mode: "read_only",
        executed: false,
        ranCommand: false,
        stopReason: null,
        ciFailed: false,
        aspects: ["acceptance", "impact"],
        previous: { reviewId: "review-1", shown: 3 },
      },
    );

    expect(report?.previous?.verdicts).toEqual([
      { index: 0, verdict: "withdrawn" },
      { index: 1, verdict: "not_fixed" },
      { index: 2, verdict: "answered" },
    ]);
  });

  test("leaves the withdrawn and the answered findings out of the findings of a re-review after a reply", () => {
    expect(
      reviewOutputFor(REVIEW_ITEM_TITLES.capped, true).findings.map(
        (finding) => finding.label,
      ),
    ).toEqual(["nits"]);
  });

  test("writes the verdicts only for a re-review", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.findings)).not.toHaveProperty(
      "previous",
    );
  });

  test("gives two findings on a line and one for the whole pull request for the pull request of the viewer", () => {
    expect(
      reviewOutputFor(REVIEW_ITEM_TITLES.findings).findings.map(
        (finding) => finding.path,
      ),
    ).toEqual([
      "src/search/filter-products.ts",
      "src/search/search-box.tsx",
      null,
    ]);
  });

  test("gives a finding with a suggestion block", () => {
    expect(
      reviewOutputFor(REVIEW_ITEM_TITLES.findings).findings[0]?.body,
    ).toContain("```suggestion");
  });

  test("gives no finding for the pull request from a fork", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.readOnly).findings).toEqual([]);
  });

  test("names no path in the review of the pull request that is held, so that no image shows a user name", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.held).summary).not.toContain("/");
  });

  test("gives no link for the pull request that waits for a draft", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.waiting).summary).not.toContain(
      "https://",
    );
  });

  test("gives no link for the pull request that is reviewed without posting", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.off).summary).not.toContain(
      "https://",
    );
  });

  test("gives a result that has nothing to fix and nothing unchecked for the clean pull request", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.clean)).toMatchObject({
      findings: [],
      unverified: [],
    });
  });

  test("gives a short review for another title", () => {
    expect(reviewOutputFor(null).findings).toEqual([]);
  });
});

describe("reviewReadEvents", () => {
  const audit = () => {
    const auditor = createReadAuditor(process.cwd(), () => {});
    for (const event of reviewReadEvents(process.cwd())) {
      auditor.observe(JSON.stringify(event));
    }
    return auditor.result();
  };

  test("is read by the audit of the factory as two reads inside the worktree and a matched tool call", () => {
    expect(audit()).toEqual({
      reads: 2,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("pairs every call with its result", () => {
    const events = reviewReadEvents("/work");

    expect(events.length % 2).toBe(0);
  });
});

describe("reviewTriageFor", () => {
  test("refuses to run the code of the stopped review", () => {
    expect(reviewTriageFor(REVIEW_ITEM_TITLES.stopped).safeToExecute).toBe(
      false,
    );
  });

  test("allows the others", () => {
    expect(reviewTriageFor(null).safeToExecute).toBe(true);
  });
});
