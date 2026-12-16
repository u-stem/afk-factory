import { describe, expect, test } from "bun:test";

import { reviewExecutePrompt } from "@/server/application/run-work-item-review-prompts";
import { createReadAuditor } from "@/server/infrastructure/agent/read-audit";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

import {
  isPreReviewPrompt,
  isReviewPrompt,
  isReviewReportSchema,
  isReviewTriageSchema,
  reviewReadEvents,
  reviewTitleOf,
} from "./fake-claude";
import { preReviewOutput } from "./pre-review-fixtures";
import {
  REVIEW_ITEM_TITLES,
  reviewOutputFor,
  reviewReadsNothing,
  reviewReadsOutside,
  reviewTriageFor,
} from "./review-fixtures";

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
            { hasSetup, previousHeadSha: null, checks },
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

describe("isPreReviewPrompt", () => {
  test("takes the prompt that asks to read the change before the pull request", () => {
    expect(
      isPreReviewPrompt(
        "次の作業項目のために書かれた変更を、別の目で読んで、直したほうがよい点を見つけてください。",
      ),
    ).toBe(true);
  });

  test("leaves the prompt of an implementation", () => {
    expect(isPreReviewPrompt("次の作業項目を実装してください。")).toBe(false);
  });

  test("leaves the prompt of a review of a pull request", () => {
    expect(isPreReviewPrompt("次の作業項目は、PR #1 のレビューです。")).toBe(
      false,
    );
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
  test("gives a result with no finding for a re-review after a fix, whatever the title", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.findings, true).findings).toEqual(
      [],
    );
  });

  test("says in the summary that the earlier findings are fixed for a re-review after a fix", () => {
    expect(reviewOutputFor(null, true).summary).toContain("どれも直っている");
  });

  test("opens the summary of a re-review after a fix with the verdict", () => {
    expect(reviewOutputFor(null, true).summary).toStartWith(
      "マージを止める欠陥はなく",
    );
  });

  test("writes one line in the summary of a re-review after a fix for each of the three earlier findings", () => {
    expect(
      reviewOutputFor(null, true)
        .summary.split("\n")
        .filter((line) => line.startsWith("- ")),
    ).toHaveLength(3);
  });

  test("writes a verdict for each of the three earlier findings for a re-review after a fix, as the report prompt asks", () => {
    const report = REVIEW_REPORT_FORMAT.parse(reviewOutputFor(null, true), {
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      stopReason: null,
      previous: { reviewId: "review-1", shown: 3 },
    });

    expect(report?.previous?.verdicts).toEqual([
      { index: 0, verdict: "fixed" },
      { index: 1, verdict: "fixed" },
      { index: 2, verdict: "answered" },
    ]);
  });

  test("writes a verdict for a finding that the reply settled, in a re-review after a reply, as the report prompt asks", () => {
    const report = REVIEW_REPORT_FORMAT.parse(
      reviewOutputFor(REVIEW_ITEM_TITLES.capped, false, true),
      {
        headSha: "a".repeat(40),
        mode: "read_only",
        executed: false,
        stopReason: null,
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
      reviewOutputFor(REVIEW_ITEM_TITLES.capped, false, true).findings.map(
        (finding) => finding.label,
      ),
    ).toEqual(["nits"]);
  });

  test("gives the result of a re-review after a fix before the result of a re-review after a reply", () => {
    expect(reviewOutputFor(null, true, true).summary).toContain(
      "どれも直っている",
    );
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

  test("is read by the audit of the factory as one read outside the worktree when it reads outside", () => {
    const auditor = createReadAuditor(process.cwd(), () => {});
    for (const event of reviewReadEvents(process.cwd(), true)) {
      auditor.observe(JSON.stringify(event));
    }

    expect(auditor.result().outside).toBe(1);
  });

  test("pairs every call with its result", () => {
    const events = reviewReadEvents("/work");

    expect(events.length % 2).toBe(0);
  });
});

describe("reviewReadsOutside", () => {
  test("is true only for the review that reads outside the worktree", () => {
    expect([
      reviewReadsOutside(REVIEW_ITEM_TITLES.held),
      reviewReadsOutside(REVIEW_ITEM_TITLES.findings),
    ]).toEqual([true, false]);
  });
});

describe("reviewReadsNothing", () => {
  test("is true only for the review that reads nothing", () => {
    expect([
      reviewReadsNothing(REVIEW_ITEM_TITLES.unconfirmed),
      reviewReadsNothing(REVIEW_ITEM_TITLES.findings),
    ]).toEqual([true, false]);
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

describe("preReviewOutput", () => {
  test("is a report that the server reads, with a finding that must be fixed and a small one", () => {
    const report = REVIEW_REPORT_FORMAT.parse(preReviewOutput(), {
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      stopReason: null,
    });

    expect(report?.findings.map((finding) => finding.label)).toEqual([
      "must",
      "nits",
    ]);
  });

  test("leaves one thing unverified", () => {
    expect(preReviewOutput().unverified).toHaveLength(1);
  });
});
