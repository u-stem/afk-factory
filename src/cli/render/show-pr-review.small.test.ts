import { describe, expect, test } from "bun:test";

import type { Run, WorkItemDetail } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { detail, NOW, run, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import { renderDetail } from "@/cli/render/show";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

const REVIEW: NonNullable<WorkItemDetail["review"]> = {
  id: "0192ce07-0000-7000-8000-000000000021",
  number: 21,
  status: "reported",
  findingCount: 3,
  rereviewPending: false,
  findingFixWait: null,
};

type Report = NonNullable<Run["reviewReport"]>;
type Finding = Report["findings"][number];

function finding(label: Finding["label"]): Finding {
  return {
    path: "src/a.ts",
    line: 1,
    label,
    depth: null,
    aspect: null,
    title: "題",
    body: "本文",
    checked: [],
  };
}

const REPORT: Report = {
  outcome: "reviewed",
  stopReason: null,
  summary: "## 総評: 直す点が1つある\n\n細かい話が続く。",
  findings: [finding("imo"), finding("must"), finding("imo")],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "executing",
  executed: true,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

function show(
  reviewRuns: readonly Run[] | "unreadable" | undefined,
  options: {
    showReview?: boolean;
    review?: WorkItemDetail["review"];
    env?: RenderEnv;
  } = {},
): string[] {
  const item = detail({
    number: 16,
    status: "in_review",
    review: options.review === undefined ? REVIEW : options.review,
  });
  return renderDetail(
    toSafe(item),
    [],
    [],
    options.env ?? PLAIN,
    `http://127.0.0.1:23500/items/${item.id}`,
    options.showReview ?? true,
    reviewRuns === undefined || reviewRuns === "unreadable"
      ? reviewRuns
      : toSafe(reviewRuns),
  );
}

// 「PR のレビュー」の節の行。見出しから、次の空行の手前まで。
function sectionOf(lines: readonly string[]): string[] {
  const start = lines.indexOf("PR のレビュー");
  if (start === -1) return [];
  return lines.slice(start, lines.indexOf("", start));
}

describe("the section of the latest review of the pull request", () => {
  test("prints the headline of the summary, the counts by label, the handoff and the command", () => {
    const lines = show([
      run({
        attempt: 2,
        result: "succeeded",
        reviewReport: REPORT,
        handoff: { outcome: "handed_off", findingCount: 3 },
      }),
    ]);

    expect(sectionOf(lines)).toEqual([
      "PR のレビュー",
      "  AFK-21 確認待ち・指摘3件 · 2回目 · 12月4日 9:10",
      "  指摘: MUST 1 · IMO 2",
      "  指摘3件を AFK-16 の修正に渡しました",
      "  概要(引用)",
      "  │ 総評: 直す点が1つある",
      "  全文を読むには: afktory show 21 --result",
    ]);
  });

  test("says that the review stopped without running the code when it handed off", () => {
    const lines = show([
      run({
        result: "succeeded",
        reviewReport: { ...REPORT, outcome: "stopped", executed: false },
        handoff: { outcome: "handed_off", findingCount: 3 },
      }),
    ]);

    expect(sectionOf(lines)).toContain(
      "  レビューはコードを動かさずに止まりましたが、指摘3件を AFK-16 の修正に渡しました",
    );
  });

  test("reads the current run, as afktory show --result of the review does", () => {
    const lines = show(
      [
        run({ attempt: 2, result: "running" }),
        run({ attempt: 1, result: "succeeded", reviewReport: REPORT }),
      ],
      { review: { ...REVIEW, status: "running", findingCount: null } },
    );

    expect(sectionOf(lines)).toEqual([
      "PR のレビュー",
      "  AFK-21 レビュー中",
      "  レビュー結果はまだありません。",
    ]);
  });

  test("says that a review that ended without a report has no result", () => {
    const lines = show([run({ result: "failed" })], {
      review: { ...REVIEW, status: "failed", findingCount: null },
    });

    expect(sectionOf(lines)).toEqual([
      "PR のレビュー",
      "  AFK-21 失敗",
      "  レビュー結果はありません。",
    ]);
  });

  test("tells that the runs of the review could not be read", () => {
    expect(sectionOf(show("unreadable"))).toEqual([
      "PR のレビュー",
      "  PR のレビューを読み込めませんでした。",
    ]);
  });

  test("tells the reason for not handing off the findings", () => {
    const lines = show([
      run({
        result: "succeeded",
        reviewReport: REPORT,
        handoff: { outcome: "setting_off", findingCount: 3 },
      }),
    ]);

    expect(sectionOf(lines)).toContain(
      "  指摘3件は「指摘の自動修正」が無効だったので渡していません",
    );
  });

  test("withholds the headline, written by the agent, when the result is not asked for", () => {
    const lines = show([run({ result: "succeeded", reviewReport: REPORT })], {
      showReview: false,
    });

    expect(sectionOf(lines)).toEqual([
      "PR のレビュー",
      "  AFK-21 確認待ち・指摘3件 · 1回目 · 12月4日 9:10",
      "  指摘: MUST 1 · IMO 2",
      "  総評は端末でないため表示していません。端末で afktory show 21 を開いて読んでください",
      "  全文を読むには: afktory show 21 --result",
    ]);
    expect(lines.join("\n")).not.toContain("総評: 直す点");
  });

  test("says that there are no findings", () => {
    const lines = show([
      run({
        result: "succeeded",
        reviewReport: { ...REPORT, findings: [], summary: "" },
      }),
    ]);

    expect(sectionOf(lines).slice(2, 5)).toEqual([
      "  指摘はありません。",
      "  概要(引用)",
      "  概要はありません。",
    ]);
  });

  test("does not count the findings of a report without the fixed form", () => {
    const lines = show([
      run({
        result: "succeeded",
        reviewReport: {
          ...REPORT,
          findings: [],
          unstructured: true,
          summary: "\n\n平文の報告",
        },
      }),
    ]);

    expect(sectionOf(lines).slice(2)).toEqual([
      "  概要(引用)",
      "  │ 平文の報告",
      "  全文を読むには: afktory show 21 --result",
    ]);
  });

  test("cuts a long headline to one line", () => {
    const reviewRuns = [
      run({
        result: "succeeded",
        reviewReport: { ...REPORT, summary: "あ".repeat(300) },
      }),
    ];

    for (const width of [80, undefined]) {
      const quoted = sectionOf(
        show(reviewRuns, { env: { ...PLAIN, width } }),
      ).filter((line) => line.includes("│"));

      expect(quoted).toHaveLength(1);
      expect(quoted[0]).toEndWith("…");
      expect(
        displayWidth(quoted[0] ?? "", { ambiguousWide: true }),
      ).toBeLessThanOrEqual(width ?? 100);
    }
  });

  test("tells that the report could not be read", () => {
    const lines = show([
      run({ result: "succeeded", reviewReportUnreadable: true }),
    ]);

    expect(sectionOf(lines).slice(2)).toEqual([
      "  レビュー結果を読み込めませんでした。",
    ]);
  });

  test("tells that the review has no result yet", () => {
    const lines = show([run({ result: "running" })], {
      review: { ...REVIEW, status: "running", findingCount: null },
    });

    expect(sectionOf(lines)).toEqual([
      "PR のレビュー",
      "  AFK-21 レビュー中",
      "  レビュー結果はまだありません。",
    ]);
  });

  test("prints no section without a review or its runs", () => {
    expect(sectionOf(show(undefined))).toEqual([]);
    expect(sectionOf(show([], { review: null }))).toEqual([]);
  });
});
