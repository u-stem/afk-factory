import { describe, expect, test } from "bun:test";

import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PrePrReviewRow } from "@/client/features/work-items/components/pre-pr-review-view";
import type { PrePrReviewView } from "@/shared/pre-pr-review-text";

const HEAD = "0123456789abcdef0123456789abcdef01234567";

const REVIEWED: PrePrReviewView = {
  headSha: HEAD,
  outcome: "reviewed",
  reason: null,
  report: {
    outcome: "reviewed",
    stopReason: null,
    summary: "A summary",
    findings: [
      {
        path: "src/cache.ts",
        line: 12,
        label: "must",
        title: "Reads the cache twice",
        body: "The second read can see a stale value.",
      },
      {
        path: null,
        line: null,
        label: "nits",
        title: "A small thing",
        body: "",
      },
    ],
    unverified: ["The tests were not run"],
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    previous: null,
    unstructured: false,
    truncated: false,
  },
  costUsd: 0.5,
  activeMs: 1000,
  forcedReason: null,
  createdAt: "2026-12-04T09:10:00.000Z",
};

const CLEAN: PrePrReviewView = {
  ...REVIEWED,
  report: REVIEWED.report && { ...REVIEWED.report, findings: [] },
};

const SKIPPED: PrePrReviewView = {
  ...REVIEWED,
  outcome: "skipped",
  reason: "budget_short",
  report: null,
};

type Options = {
  readonly showHead?: boolean;
  readonly open?: boolean;
  readonly openFindings?: ReadonlySet<number>;
  readonly onToggle?: () => void;
  readonly onToggleFinding?: (index: number) => void;
};

function view(review: PrePrReviewView, options: Options = {}) {
  return PrePrReviewRow({
    review,
    showHead: options.showHead ?? false,
    bodyId: "body-1",
    open: options.open ?? false,
    onToggle: options.onToggle ?? (() => {}),
    openFindings: options.openFindings ?? new Set(),
    onToggleFinding: options.onToggleFinding ?? (() => {}),
  });
}

function html(review: PrePrReviewView, options: Options = {}): string {
  return renderToStaticMarkup(view(review, options));
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
}

// 要素の属性。要素の型は、属性を unknown で持つ。
function propsOf(element: ReactElement): Record<string, unknown> {
  const props: unknown = element.props;
  return typeof props === "object" && props !== null
    ? Object.fromEntries(Object.entries(props))
    : {};
}

// 要素の木から、述語に合う要素を集める。
function collect(
  node: unknown,
  matches: (props: Record<string, unknown>) => boolean,
): ReactElement[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => collect(child, matches));
  }
  if (!isValidElement(node)) return [];
  const props = propsOf(node);
  return [
    ...(matches(props) ? [node] : []),
    ...collect(props.children, matches),
  ];
}

describe("PrePrReviewRow", () => {
  test("says the number of the findings and of the ones that must be fixed", () => {
    expect(textOf(html(REVIEWED))).toContain(
      "PR 前のレビュー: 指摘 2 件（MUST 1）",
    );
  });

  test("says that the risk made the change a target although the setting was off", () => {
    expect(textOf(html({ ...CLEAN, forcedReason: "risk" }))).toContain(
      "PR 前のレビュー: 指摘なし · 危険度が高いため対象（設定は切）",
    );
  });

  test("says that the criteria made the change a target although the setting was off", () => {
    expect(textOf(html({ ...CLEAN, forcedReason: "requirements" }))).toContain(
      "PR 前のレビュー: 指摘なし · 受け入れ条件があるため対象（設定は切）",
    );
  });

  test("says that a review without findings found none", () => {
    expect(textOf(html(CLEAN))).toContain("PR 前のレビュー: 指摘なし");
  });

  test("says that a skipped review was skipped, with the reason", () => {
    expect(textOf(html(SKIPPED))).toContain(
      "PR 前のレビュー: 見送り（実行の金額の残りが足りなかったため）",
    );
  });

  test("says that a failed review failed, with the reason", () => {
    expect(
      textOf(html({ ...SKIPPED, outcome: "failed", reason: "agent_error" })),
    ).toContain(
      "PR 前のレビュー: 失敗（エージェントの起動が終わらなかったため）",
    );
  });

  test("puts a button on a review with findings", () => {
    expect(html(REVIEWED)).toContain("<button");
  });

  test("puts a button on a review without findings, which still has a summary to read", () => {
    expect(html(CLEAN)).toContain("<button");
  });

  test("puts no button on a skipped review", () => {
    expect(html(SKIPPED)).not.toContain("<button");
  });

  test("tells a closed list by aria-expanded", () => {
    expect(html(REVIEWED)).toContain('aria-expanded="false"');
  });

  test("tells an open list by aria-expanded", () => {
    expect(html(REVIEWED, { open: true })).toContain('aria-expanded="true"');
  });

  test("points the button at the place of the list", () => {
    expect(html(REVIEWED)).toContain('aria-controls="body-1"');
  });

  test("keeps the place of the list while it is closed", () => {
    expect(html(REVIEWED)).toContain('id="body-1"');
  });

  test("shows no finding while it is closed", () => {
    expect(textOf(html(REVIEWED))).not.toContain("Reads the cache twice");
  });

  test("lists the findings by their titles when it is open", () => {
    expect(textOf(html(REVIEWED, { open: true }))).toContain(
      "Reads the cache twice",
    );
  });

  test("shows the place and the label of a finding when it is open", () => {
    expect(textOf(html(REVIEWED, { open: true }))).toContain("src/cache.ts:12");
  });

  test("shows the summary when it is open", () => {
    expect(textOf(html(CLEAN, { open: true }))).toContain("A summary");
  });

  test("does not show the summary while it is closed", () => {
    expect(textOf(html(CLEAN))).not.toContain("A summary");
  });

  test("shows the things that were not verified when it is open", () => {
    expect(textOf(html(CLEAN, { open: true }))).toContain(
      "The tests were not run",
    );
  });

  test("names the list of the things that were not verified", () => {
    expect(textOf(html(CLEAN, { open: true }))).toContain("確かめていないこと");
  });

  test("leaves out the list of the things that were not verified when there is none", () => {
    const none = {
      ...CLEAN,
      report: CLEAN.report && { ...CLEAN.report, unverified: [] },
    };

    expect(textOf(html(none, { open: true }))).not.toContain(
      "確かめていないこと",
    );
  });

  test("shows that the report was cut when it is open", () => {
    const cut = {
      ...CLEAN,
      report: CLEAN.report && { ...CLEAN.report, truncated: true },
    };

    expect(textOf(html(cut, { open: true }))).toContain("省いています");
  });

  test("does not say that the report was cut for a whole one", () => {
    expect(textOf(html(CLEAN, { open: true }))).not.toContain("省いています");
  });

  test("calls a finding without a place the whole change, not the whole PR", () => {
    expect(textOf(html(REVIEWED, { open: true }))).toContain("変更全体");
  });

  test("does not call a finding without a place the whole PR", () => {
    expect(textOf(html(REVIEWED, { open: true }))).not.toContain("PR 全体");
  });

  test("shows the body of an open finding", () => {
    expect(
      textOf(html(REVIEWED, { open: true, openFindings: new Set([0]) })),
    ).toContain("The second read can see a stale value.");
  });

  test("does not show the body of a finding that is not open", () => {
    expect(textOf(html(REVIEWED, { open: true }))).not.toContain(
      "The second read can see a stale value.",
    );
  });

  test("shows the head commit when it is told to", () => {
    expect(textOf(html(REVIEWED, { showHead: true }))).toContain("0123456");
  });

  test("shows no head commit by default", () => {
    expect(textOf(html(REVIEWED))).not.toContain("0123456");
  });

  test("tells that the button was pressed", () => {
    const pressed: string[] = [];
    const [button] = collect(
      view(REVIEWED, { onToggle: () => pressed.push("list") }),
      (props) => props.type === "button",
    );
    const onClick = button === undefined ? undefined : propsOf(button).onClick;
    if (typeof onClick === "function") onClick();

    expect(pressed).toEqual(["list"]);
  });

  test("tells which finding was pressed", () => {
    const pressed: number[] = [];
    const rows = collect(
      view(REVIEWED, {
        open: true,
        onToggleFinding: (index) => pressed.push(index),
      }),
      (props) => "onToggle" in props && "finding" in props,
    );
    const onToggle =
      rows[1] === undefined ? undefined : propsOf(rows[1]).onToggle;
    if (typeof onToggle === "function") onToggle();

    expect(pressed).toEqual([1]);
  });
});
