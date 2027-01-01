import { describe, expect, test } from "bun:test";

import {
  attemptReportNote,
  detailEntryOf,
  detailTabsOf,
  isReportEntry,
  type ReportData,
  reportLayoutOf,
  reportPlainText,
  resultViewOf,
  sameReport,
  titleParts,
  titleText,
} from "@/client/features/work-items/lib/investigation-result";
import type { ReviewReport } from "@/shared/api-types";
import type { ReviewPostView as ReviewPost } from "@/shared/review-post-text";

const STRUCTURED: ReportData = {
  overview: "概要です。",
  conclusion: "結論です。",
  confidence: "medium",
  confidenceReason: "読んだが、動かしていない。",
  findings: [
    { title: "調査1", body: "本文1", references: ["src/a.ts:1", "src/b.ts:2"] },
    { title: "調査2", body: "本文2", references: [] },
  ],
  scope: ["`src/` を読んだ"],
  unverified: ["未確認1"],
  nextSteps: ["次の一手1"],
  unstructured: false,
  truncated: false,
};

const REVIEW: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "The change reads the cache twice.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const ENTRY_BASE = {
  kind: "investigation",
  source: "ui",
  status: "reported",
  run: null,
  startBlocker: null,
  changeRequestQueued: false,
  pullRequestConflicting: false,
  inputState: null,
  splitParent: false,
} as const;

describe("detailTabsOf", () => {
  test("puts the result between the description and the runs for an investigation", () => {
    expect(detailTabsOf({ kind: "investigation", source: "ui" })).toEqual([
      "description",
      "result",
      "runs",
      "log",
    ]);
  });

  test("leaves out the description, which a review never has", () => {
    expect(
      detailTabsOf({ kind: "review", source: "github_pull_request" }),
    ).toEqual(["result", "runs", "log"]);
  });

  test("leaves out the description of an audit, which is written for the agent", () => {
    expect(detailTabsOf({ kind: "investigation", source: "audit" })).toEqual([
      "result",
      "runs",
      "log",
    ]);
  });

  test.each(["feature", "bug", "chore", "setup"] as const)(
    "keeps the description, the runs and the log for the other kinds (%s)",
    (kind) => {
      expect(detailTabsOf({ kind, source: "ui" })).toEqual([
        "description",
        "runs",
        "log",
      ]);
    },
  );
});

describe("isReportEntry", () => {
  test.each(["reported", "done"] as const)(
    "is true for an investigation that is %s",
    (status) => {
      expect(isReportEntry({ kind: "investigation", status })).toBe(true);
    },
  );

  test.each(["todo", "running", "paused", "failed", "canceled"] as const)(
    "is false for an investigation that is %s",
    (status) => {
      expect(isReportEntry({ kind: "investigation", status })).toBe(false);
    },
  );

  test("is true for a review that is reported", () => {
    expect(isReportEntry({ kind: "review", status: "reported" })).toBe(true);
  });

  test("is false for another kind that is done", () => {
    expect(isReportEntry({ kind: "feature", status: "done" })).toBe(false);
  });
});

describe("detailEntryOf", () => {
  test.each(["reported", "done"] as const)(
    "opens the result of an investigation that is %s",
    (status) => {
      expect(detailEntryOf({ ...ENTRY_BASE, status })).toBe("result");
    },
  );

  test("opens the result of a reported review", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, kind: "review" })).toBe("result");
  });

  test.each(["todo", "on_hold", "running", "canceled"] as const)(
    "opens the runs of a review that is %s, which has no result to read",
    (status) => {
      expect(detailEntryOf({ ...ENTRY_BASE, kind: "review", status })).toBe(
        "runs",
      );
    },
  );

  test.each(["awaiting_children", "done", "canceled"] as const)(
    "opens the runs of a parent that is %s, where its sub-items are listed",
    (status) => {
      expect(
        detailEntryOf({
          ...ENTRY_BASE,
          kind: "feature",
          status,
          splitParent: true,
        }),
      ).toBe("runs");
    },
  );

  test("opens the result of a reported audit", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, source: "audit" })).toBe("result");
  });

  test.each(["todo", "on_hold", "running", "canceled"] as const)(
    "opens the runs of an audit that is %s, which has no result to read",
    (status) => {
      expect(detailEntryOf({ ...ENTRY_BASE, source: "audit", status })).toBe(
        "runs",
      );
    },
  );

  test("opens the result of a reported investigation even when its row carries a conflict mark", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, pullRequestConflicting: true })).toBe(
      "result",
    );
  });

  test("opens the runs of a feature in review whose pull request conflicts", () => {
    expect(
      detailEntryOf({
        ...ENTRY_BASE,
        kind: "feature",
        status: "in_review",
        pullRequestConflicting: true,
      }),
    ).toBe("runs");
  });

  test("opens the description of an investigation that waits to start", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, status: "todo" })).toBe(
      "description",
    );
  });

  test("opens the runs of an investigation that cannot start", () => {
    expect(
      detailEntryOf({
        ...ENTRY_BASE,
        status: "todo",
        startBlocker: "investigation_backlog",
      }),
    ).toBe("runs");
  });

  test.each(["unanswered", "queued"] as const)(
    "opens the runs of a feature that waits for input (%s)",
    (inputState) => {
      expect(
        detailEntryOf({
          ...ENTRY_BASE,
          kind: "feature",
          status: "awaiting_input",
          run: {
            phase: "verifying",
            fixCount: 2,
            result: "failed",
            failureKind: "checks_failed",
            limitStop: null,
            startedAt: "2026-12-04T01:00:00.000Z",
            prNumber: null,
            prUrl: null,
            pauseReason: null,
            resumeRequested: false,
            activeMs: 0,
            pausedMs: 0,
            resumesAt: null,
            stopResume: "none",
            originRunId: null,
          },
          inputState,
        }),
      ).toBe("runs");
    },
  );

  test("opens the description of a done feature that was not split", () => {
    expect(
      detailEntryOf({ ...ENTRY_BASE, kind: "feature", status: "done" }),
    ).toBe("description");
  });

  test("opens the runs of an item that waits to start when its Issue changed, where the notice is", () => {
    expect(
      detailEntryOf({ ...ENTRY_BASE, status: "todo", issueChanged: true }),
    ).toBe("runs");
  });

  test("opens the runs of an item whose CI after the merge failed, as the notification does", () => {
    expect(
      detailEntryOf({
        ...ENTRY_BASE,
        status: "merge_checking",
        postMergeProblem: "ci_failed",
      }),
    ).toBe("runs");
  });

  test("opens the description of an item that only waits for the CI after the merge", () => {
    expect(
      detailEntryOf({
        ...ENTRY_BASE,
        status: "merge_checking",
        postMergeProblem: null,
      }),
    ).toBe("description");
  });

  test("opens the description of an item that waits to start when its Issue did not change", () => {
    expect(
      detailEntryOf({ ...ENTRY_BASE, status: "todo", issueChanged: false }),
    ).toBe("description");
  });

  test("opens the runs of a reported investigation when its Issue changed, as the notification does", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, issueChanged: true })).toBe("runs");
  });

  test("opens the runs of a done review when its Issue changed", () => {
    expect(
      detailEntryOf({
        ...ENTRY_BASE,
        kind: "review",
        status: "done",
        issueChanged: true,
      }),
    ).toBe("runs");
  });

  test("opens the result of a reported investigation whose Issue did not change", () => {
    expect(detailEntryOf({ ...ENTRY_BASE, issueChanged: false })).toBe(
      "result",
    );
  });
});

describe("resultViewOf", () => {
  const NO_REVIEW = {
    reviewReport: null,
    reviewReportUnreadable: false,
    reviewPost: null,
  };
  const WITH = {
    id: "run-2",
    report: STRUCTURED,
    reportUnreadable: false,
    ...NO_REVIEW,
  };
  const WITHOUT = {
    id: "run-2",
    report: null,
    reportUnreadable: false,
    ...NO_REVIEW,
  };
  const BROKEN = {
    id: "run-2",
    report: null,
    reportUnreadable: true,
    ...NO_REVIEW,
  };
  const OLD = {
    id: "run-1",
    report: STRUCTURED,
    reportUnreadable: false,
    ...NO_REVIEW,
  };
  const REVIEWED = {
    id: "run-3",
    report: null,
    reportUnreadable: false,
    reviewReport: REVIEW,
    reviewReportUnreadable: false,
    reviewPost: null,
  };
  const REVIEW_BROKEN = {
    id: "run-3",
    report: null,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: true,
    reviewPost: null,
  };
  const REPORTED = { kind: "investigation", status: "reported" } as const;

  test.each(["reply", "relabel"] as const)(
    "shows the report of the latest run of a review that waits for a re-review (%s)",
    (rereviewPending) => {
      expect(
        resultViewOf({ kind: "review", status: "todo", rereviewPending }, [
          REVIEWED,
        ]),
      ).toMatchObject({ kind: "review", runId: "run-3" });
    },
  );

  test("keeps the last report of a review readable when the re-review run failed", () => {
    expect(
      resultViewOf({ kind: "review", status: "failed" }, [
        { ...WITHOUT, id: "run-4" },
        REVIEWED,
      ]),
    ).toMatchObject({ kind: "review", runId: "run-3" });
  });

  test("shows nothing for a failed review that never had a report", () => {
    expect(
      resultViewOf({ kind: "review", status: "failed" }, [
        { ...WITHOUT, id: "run-4" },
      ]),
    ).toEqual({ kind: "empty" });
  });

  test("shows no old report for a failed investigation", () => {
    expect(
      resultViewOf({ kind: "investigation", status: "failed" }, [
        { ...WITHOUT, id: "run-4" },
        OLD,
      ]),
    ).toEqual({ kind: "empty" });
  });

  test("shows no report of a waiting item that waits for no re-review", () => {
    expect(
      resultViewOf({ kind: "review", status: "todo", rereviewPending: null }, [
        REVIEWED,
      ]),
    ).toEqual({ kind: "empty" });
  });

  test.each(["reported", "done"] as const)(
    "shows the report of the latest run of an investigation that is %s",
    (status) => {
      expect(
        resultViewOf({ kind: "investigation", status }, [WITH, OLD]),
      ).toEqual({ kind: "report", runId: "run-2", report: STRUCTURED });
    },
  );

  test.each([
    "todo",
    "running",
    "paused",
    "failed",
    "canceled",
    "on_hold",
  ] as const)(
    "shows no report of an investigation that is %s, although an older run has one",
    (status) => {
      expect(
        resultViewOf({ kind: "investigation", status }, [WITHOUT, OLD]),
      ).toEqual({ kind: "empty" });
    },
  );

  test("shows no report of an investigation that waits again, although the latest run still has one", () => {
    expect(
      resultViewOf({ kind: "investigation", status: "todo" }, [WITH]),
    ).toEqual({ kind: "empty" });
  });

  test("shows the review report of the latest run of a review that is reported", () => {
    expect(
      resultViewOf({ kind: "review", status: "reported" }, [REVIEWED, OLD]),
    ).toEqual({
      kind: "review",
      runId: "run-3",
      report: REVIEW,
      reviewPost: null,
      findingFixes: [],
    });
  });

  test("gives the state of each finding of the review report", () => {
    const fixes = [{ index: 0, status: "fixed" }] as const;

    expect(
      resultViewOf({ kind: "review", status: "reported" }, [
        { ...REVIEWED, findingFixes: fixes },
      ]),
    ).toMatchObject({ kind: "review", findingFixes: fixes });
  });

  test("shows no review report of a review that waits again", () => {
    expect(
      resultViewOf({ kind: "review", status: "todo" }, [REVIEWED]),
    ).toEqual({ kind: "empty" });
  });

  test("tells that the review report could not be read", () => {
    expect(
      resultViewOf({ kind: "review", status: "reported" }, [REVIEW_BROKEN]),
    ).toEqual({ kind: "unreadable" });
  });

  test("shows nothing while the latest run has no report", () => {
    expect(resultViewOf(REPORTED, [WITHOUT, OLD])).toEqual({ kind: "empty" });
  });

  test("shows nothing without a run", () => {
    expect(resultViewOf(REPORTED, [])).toEqual({ kind: "empty" });
  });

  test("tells that the report could not be read when the latest run has one that cannot be read", () => {
    expect(resultViewOf(REPORTED, [BROKEN, OLD])).toEqual({
      kind: "unreadable",
    });
  });

  test("does not tell that the report could not be read once the item waits again", () => {
    expect(
      resultViewOf({ kind: "investigation", status: "todo" }, [BROKEN]),
    ).toEqual({ kind: "empty" });
  });
});

describe("attemptReportNote", () => {
  const RUNS = [
    { id: "run-3", report: STRUCTURED, reviewReport: null, reviewPost: null },
    { id: "run-2", report: null, reviewReport: null, reviewPost: null },
    { id: "run-1", report: STRUCTURED, reviewReport: null, reviewPost: null },
  ];
  const REPORTED = { kind: "investigation", status: "reported" } as const;

  function postOf(trigger: "label" | "relabel" | "reply" | "fix"): ReviewPost {
    return {
      enabled: true,
      trigger,
      followsHeadSha: null,
      rereviewsLeft: 3,
      rereviewLimit: 3,
      lineComments: null,
      requested: false,
      requestable: false,
      reviewOn: true,
      threadResolves: [],
      readsCheck: null,
      readCount: 0,
      unreadFiles: null,
      post: null,
    };
  }

  // 1つめの実行のレビューに、次の回(2つめ)のきっかけを付けた一覧。
  function reReviewed(trigger: "label" | "relabel" | "reply" | "fix") {
    return [
      {
        id: "run-2",
        report: null,
        reviewReport: REVIEW,
        reviewPost: postOf(trigger),
      },
      { id: "run-1", report: null, reviewReport: REVIEW, reviewPost: null },
    ];
  }

  test("points to the result tab for the run whose report the tab shows", () => {
    expect(attemptReportNote(REPORTED, RUNS, "run-3")).toBe("open");
  });

  test("says an older report was discarded", () => {
    expect(attemptReportNote(REPORTED, RUNS, "run-1")).toBe("discarded");
  });

  test("says the report of the latest run was discarded once the item waits again", () => {
    expect(
      attemptReportNote(
        { kind: "investigation", status: "todo" },
        RUNS,
        "run-3",
      ),
    ).toBe("discarded");
  });

  test("points to the result tab for the last report of a review whose re-review run failed", () => {
    expect(
      attemptReportNote(
        { kind: "review", status: "failed" },
        [
          { id: "run-5", report: null, reviewReport: null, reviewPost: null },
          { id: "run-4", report: null, reviewReport: REVIEW, reviewPost: null },
        ],
        "run-4",
      ),
    ).toBe("open");
  });

  test("points to the result tab for the report of a review that waits for a re-review", () => {
    expect(
      attemptReportNote(
        { kind: "review", status: "todo", rereviewPending: "reply" },
        [{ id: "run-4", report: null, reviewReport: REVIEW, reviewPost: null }],
        "run-4",
      ),
    ).toBe("open");
  });

  test("points to the result tab for the review report of the latest run", () => {
    expect(
      attemptReportNote(
        { kind: "review", status: "reported" },
        [{ id: "run-4", report: null, reviewReport: REVIEW, reviewPost: null }],
        "run-4",
      ),
    ).toBe("open");
  });

  test("marks the report that the re-review after a fix followed as continued", () => {
    expect(
      attemptReportNote(
        { kind: "review", status: "reported" },
        reReviewed("fix"),
        "run-1",
      ),
    ).toBe("continued");
  });

  test.each(["label", "relabel", "reply"] as const)(
    "still says the report was discarded when the re-review of %s followed",
    (trigger) => {
      expect(
        attemptReportNote(
          { kind: "review", status: "reported" },
          reReviewed(trigger),
          "run-1",
        ),
      ).toBe("discarded");
    },
  );

  test("says nothing for a run without a report", () => {
    expect(attemptReportNote(REPORTED, RUNS, "run-2")).toBeUndefined();
  });

  test("says nothing for a run that is not in the list", () => {
    expect(attemptReportNote(REPORTED, RUNS, "run-9")).toBeUndefined();
  });
});

describe("reportLayoutOf", () => {
  test("lays out an unstructured report as text only", () => {
    expect(
      reportLayoutOf({
        ...STRUCTURED,
        overview: null,
        conclusion: "長い文",
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: true,
        truncated: false,
      }),
    ).toEqual({ kind: "unstructured", text: "長い文" });
  });

  test("keeps the overview of a structured report", () => {
    expect(reportLayoutOf(STRUCTURED)).toMatchObject({
      overview: "概要です。",
    });
  });

  test("has an empty overview when the report has none", () => {
    expect(reportLayoutOf({ ...STRUCTURED, overview: null })).toMatchObject({
      overview: "",
    });
  });

  test("keeps the conclusion of a structured report", () => {
    expect(reportLayoutOf(STRUCTURED)).toMatchObject({
      kind: "structured",
      conclusion: "結論です。",
    });
  });

  test("keeps the confidence with its reason", () => {
    expect(reportLayoutOf(STRUCTURED)).toMatchObject({
      confidence: { level: "medium", reason: "読んだが、動かしていない。" },
    });
  });

  test("has no confidence when the report has none", () => {
    expect(
      reportLayoutOf({
        ...STRUCTURED,
        confidence: null,
        confidenceReason: null,
      }),
    ).toMatchObject({ confidence: null });
  });

  test.each([
    ["null", null],
    ["empty", ""],
    ["blank", "  "],
  ])(
    "keeps the level with no reason when the reason is %s",
    (_case, reason) => {
      expect(
        reportLayoutOf({ ...STRUCTURED, confidenceReason: reason }),
      ).toMatchObject({ confidence: { level: "medium" } });
    },
  );

  test("trims the reason of the confidence", () => {
    expect(
      reportLayoutOf({ ...STRUCTURED, confidenceReason: " 読んだ " }),
    ).toMatchObject({ confidence: { reason: "読んだ" } });
  });

  test("keeps the scope", () => {
    expect(reportLayoutOf(STRUCTURED)).toMatchObject({
      scope: ["`src/` を読んだ"],
    });
  });

  test("keeps the findings with their references", () => {
    const layout = reportLayoutOf(STRUCTURED);

    expect(
      layout.kind === "structured" && layout.findings[0]?.references,
    ).toEqual(["src/a.ts:1", "src/b.ts:2"]);
  });

  test("leaves out a section without items", () => {
    const layout = reportLayoutOf({
      ...STRUCTURED,
      findings: [],
      scope: [],
      unverified: [],
      nextSteps: [],
    });

    expect(layout).toMatchObject({
      kind: "structured",
      findings: [],
      scope: [],
      unverified: [],
      nextSteps: [],
    });
  });

  test("drops items that are only white space", () => {
    const layout = reportLayoutOf({
      ...STRUCTURED,
      scope: [" ", "読んだ"],
      unverified: ["  ", "確かめていない"],
      nextSteps: ["", "\n"],
    });

    expect(layout).toMatchObject({
      scope: ["読んだ"],
      unverified: ["確かめていない"],
      nextSteps: [],
    });
  });

  test("drops references that are only white space", () => {
    const layout = reportLayoutOf({
      ...STRUCTURED,
      findings: [{ title: "題", body: "本文", references: ["", "src/a.ts:1"] }],
    });

    expect(
      layout.kind === "structured" && layout.findings[0]?.references,
    ).toEqual(["src/a.ts:1"]);
  });
});

describe("titleParts", () => {
  test("keeps a title without code as one plain part", () => {
    expect(titleParts("送料の計算")).toEqual([
      { text: "送料の計算", code: false },
    ]);
  });

  test("sets the text between backticks as a name", () => {
    expect(titleParts("前方に `%` を付けている")).toEqual([
      { text: "前方に ", code: false },
      { text: "%", code: true },
      { text: " を付けている", code: false },
    ]);
  });

  test("handles code at both ends", () => {
    expect(titleParts("`a` と `b`")).toEqual([
      { text: "a", code: true },
      { text: " と ", code: false },
      { text: "b", code: true },
    ]);
  });

  test("keeps a lone backtick as text", () => {
    expect(titleParts("a ` b")).toEqual([{ text: "a ` b", code: false }]);
  });

  test("keeps empty backticks as text", () => {
    expect(titleParts("a `` b")).toEqual([{ text: "a `` b", code: false }]);
  });
});

describe("titleText", () => {
  test("drops the backticks around every name", () => {
    expect(titleText("`a.ts` が `null` を返す")).toBe("a.ts が null を返す");
  });

  test("keeps a title without code as it is", () => {
    expect(titleText("送料の計算")).toBe("送料の計算");
  });

  test("keeps a backtick that encloses nothing", () => {
    expect(titleText("a ` b")).toBe("a ` b");
  });
});

describe("reportPlainText", () => {
  test("puts the sections in the order of the chapters, separated by a blank line", () => {
    expect(reportPlainText(STRUCTURED)).toBe(
      [
        "概要\n概要です。",
        "調べた範囲\n- `src/` を読んだ",
        "結論\n結論です。\n確信度: 中 · 読んだが、動かしていない。",
        "確認していないこと\n- 未確認1",
        "次の一手\n- 次の一手1",
        "調査内容\n調査1\n本文1\nsrc/a.ts:1\nsrc/b.ts:2\n\n調査2\n本文2",
      ].join("\n\n"),
    );
  });

  test("gives the confidence alone when it has no reason", () => {
    expect(
      reportPlainText({
        ...STRUCTURED,
        overview: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
      }),
    ).toBe("結論\n結論です。\n確信度: 中");
  });

  test("leaves out the sections that are empty", () => {
    expect(
      reportPlainText({
        ...STRUCTURED,
        overview: null,
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
      }),
    ).toBe("結論\n結論です。");
  });

  test("leaves out the body of a finding that has none", () => {
    expect(
      reportPlainText({
        ...STRUCTURED,
        overview: null,
        conclusion: "答え",
        confidence: null,
        confidenceReason: null,
        findings: [{ title: "題", body: "  ", references: [] }],
        scope: [],
        unverified: [],
        nextSteps: [],
      }),
    ).toBe("結論\n答え\n\n調査内容\n題");
  });

  test("gives the text of a report that could not take the form as it is", () => {
    expect(
      reportPlainText({
        ...STRUCTURED,
        conclusion: "平文の\n答え",
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: true,
      }),
    ).toBe("平文の\n答え");
  });
});

describe("sameReport", () => {
  test("is true for the same object", () => {
    expect(sameReport(STRUCTURED, STRUCTURED)).toBe(true);
  });

  test("is true for a copy with the same content, as a reload makes", () => {
    expect(sameReport(STRUCTURED, structuredClone(STRUCTURED))).toBe(true);
  });

  test("is false when the conclusion differs", () => {
    expect(
      sameReport(STRUCTURED, { ...STRUCTURED, conclusion: "別の結論" }),
    ).toBe(false);
  });

  test("is false when only a reference of a finding differs", () => {
    const other: ReportData = {
      ...STRUCTURED,
      findings: [
        { title: "調査1", body: "本文1", references: ["src/a.ts:2"] },
        { title: "調査2", body: "本文2", references: [] },
      ],
    };

    expect(sameReport(STRUCTURED, other)).toBe(false);
  });

  test("is false when the report was cut", () => {
    expect(sameReport(STRUCTURED, { ...STRUCTURED, truncated: true })).toBe(
      false,
    );
  });
});
