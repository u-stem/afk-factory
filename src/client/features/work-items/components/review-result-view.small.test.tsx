import { describe, expect, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport, Run } from "@/shared/api-types";
import type { ReviewPostView } from "@/shared/review-post-text";

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      label: "imo",
      title: "Reads the cache twice",
      body: "The second read can see a stale value.\nUse one read.",
    },
    {
      path: "docs/cache.md",
      line: null,
      label: "nits",
      title: "",
      body: "The page does not mention the cache.",
    },
  ],
  unverified: ["The tests were not run"],
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  unstructured: false,
  truncated: false,
};

const POSTED: ReviewPostView = {
  enabled: true,
  trigger: "label",
  followsHeadSha: null,
  rereviewsLeft: 3,
  rereviewLimit: 3,
  lineComments: 2,
  requested: false,
  requestable: false,
  readsCheck: "confined",
  readCount: 4,
  post: {
    state: "posted",
    reason: null,
    attempts: 1,
    final: false,
    unwatched: false,
    url: "https://github.com/acme/blog/pull/31#pullrequestreview-9",
    draft: false,
    status: "success",
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
};

function render(
  report: ReviewReport,
  reviewPost: ReviewPostView | null = null,
  findingFixes: Run["findingFixes"] = [],
  options: { readonly postAction?: ReactNode } = {},
): string {
  return renderToStaticMarkup(
    <ReviewResultView
      report={report}
      reviewPost={reviewPost}
      findingFixes={findingFixes}
      postAction={options.postAction ?? null}
    />,
  );
}

// 折り返しの印(`<wbr>`)などを除いた、読む文字。
function text(report: ReviewReport): string {
  return render(report).replaceAll(/<[^>]*>/g, "");
}

// 見出しを、段と読む文字の並びにする。
function headings(report: ReviewReport): string[] {
  return [...render(report).matchAll(/<h([1-6])[^>]*>(.*?)<\/h\1>/g)].map(
    (match) => `h${match[1]}:${(match[2] ?? "").replaceAll(/<[^>]*>/g, "")}`,
  );
}

describe("the reason why the code was not run", () => {
  const STOPPED: ReviewReport = {
    ...REPORT,
    mode: "executing",
    outcome: "stopped",
    stopReason: "The build script is odd.",
  };

  test("is shown in a quotation, apart from the line of the mode", () => {
    expect(render(STOPPED)).toContain("<blockquote");
  });

  test("is not mixed into the line of the mode", () => {
    expect(text(STOPPED)).toContain(
      "コードは動かしていません。理由The build script is odd.",
    );
  });

  test("is named the reason when the run did not begin", () => {
    expect(text(STOPPED)).toContain("理由");
  });

  test("is named the reason for stopping when the run had begun", () => {
    expect(text({ ...STOPPED, executed: true })).toContain("止めた理由");
  });

  test("is not shown when there is none", () => {
    expect(render(REPORT)).not.toContain("<blockquote");
  });
});

describe("ReviewResultView", () => {
  test("puts the chapters on the second level and a finding on the third", () => {
    expect(headings(REPORT)).toEqual([
      "h2:概要",
      "h2:指摘",
      "h3:Reads the cache twice",
      "h2:確かめていないこと",
    ]);
  });

  test("shows the location of a finding with its line", () => {
    expect(text(REPORT)).toContain("src/cache.ts:12");
  });

  test("shows the location of a finding of the whole file without a line", () => {
    expect(text(REPORT)).not.toContain("docs/cache.md:");
  });

  test("names the label of a finding in words", () => {
    expect(render(REPORT)).toContain("IMO");
  });

  test("shows the location of a finding for the whole pull request as a word", () => {
    expect(
      text({
        ...REPORT,
        findings: [
          {
            path: null,
            line: null,
            label: "imo",
            title: "Split it",
            body: "Too much.",
          },
        ],
      }),
    ).toContain("PR 全体");
  });

  test("shows the body of a finding as Markdown", () => {
    const html = render({
      ...REPORT,
      findings: [
        {
          path: "a.ts",
          line: 1,
          label: "nits",
          title: "t",
          body: "A **bold** word and `code`.\n\n- one\n- two",
        },
      ],
    });

    expect(html).toContain("<strong>bold</strong>");
  });

  test("shows a list of the body of a finding as a list", () => {
    const html = render({
      ...REPORT,
      findings: [
        {
          path: "a.ts",
          line: 1,
          label: "nits",
          title: "t",
          body: "- one\n- two",
        },
      ],
    });

    expect(html).toContain("<li>one</li>");
  });

  test("shows the summary as Markdown", () => {
    expect(render({ ...REPORT, summary: "A `code` word." })).toContain(
      "<code>code</code>",
    );
  });

  test("shows an item that was not checked as Markdown", () => {
    expect(
      render({ ...REPORT, unverified: ["The `tests` were not run"] }),
    ).toContain("<code>tests</code>");
  });

  test("does not make a link that can be pressed", () => {
    const html = render({
      ...REPORT,
      findings: [
        {
          path: "a.ts",
          line: 1,
          label: "nits",
          title: "t",
          body: "[link](https://evil.example/x)",
        },
      ],
    });

    expect(html).not.toContain('href="https://evil.example/x"');
  });

  test("shows the mode of a read-only review", () => {
    expect(render(REPORT)).toContain(
      "コードは動かしていません。この PR は読むだけにしています。",
    );
  });

  test("shows that the code was run", () => {
    expect(render({ ...REPORT, mode: "executing", executed: true })).toContain(
      "コードを動かして確かめました。",
    );
  });

  test("shows the reviewed commit in short form", () => {
    expect(render(REPORT)).toContain("0123456");
  });

  test("does not link the pull request, which the right column already links", () => {
    expect(render(REPORT)).not.toContain("github.com");
  });

  test("tells that there is no finding", () => {
    expect(render({ ...REPORT, findings: [] })).toContain("指摘はありません。");
  });

  test("leaves the findings out of an unstructured report", () => {
    expect(
      headings({ ...REPORT, unstructured: true, findings: [], unverified: [] }),
    ).toEqual(["h2:概要"]);
  });

  test("leaves out the unverified items when there is none", () => {
    expect(headings({ ...REPORT, unverified: [] })).not.toContain(
      "h2:確かめていないこと",
    );
  });

  test("says when the report is cut short", () => {
    expect(render({ ...REPORT, truncated: true })).toContain(
      "長いため一部を省いています。",
    );
  });

  test("leaves the posting out without its state", () => {
    expect(text(REPORT)).not.toContain("投稿");
  });

  test("tells that the review was sent to GitHub", () => {
    expect(render(REPORT, POSTED)).toContain("GitHub に送りました。");
  });

  test("links the review that was written", () => {
    expect(render(REPORT, POSTED)).toContain(
      'href="https://github.com/acme/blog/pull/31#pullrequestreview-9"',
    );
  });

  test("tells that the status was set", () => {
    expect(render(REPORT, POSTED)).toContain(
      "コミットステータスを付けました。",
    );
  });

  test("tells that nothing was written while the posting is off", () => {
    expect(render(REPORT, { ...POSTED, enabled: false, post: null })).toContain(
      "書いていません。「レビューの投稿」が切れています。",
    );
  });

  test("says nothing of a re-review for the first review", () => {
    expect(render(REPORT, POSTED)).not.toContain("再レビュー");
  });

  test("tells that a reply started the re-review, which review it follows and how many are left", () => {
    const html = render(REPORT, {
      ...POSTED,
      trigger: "reply",
      followsHeadSha: "0123456789abcdef0123456789abcdef01234567",
      rereviewsLeft: 1,
    }).replaceAll(/<[^>]*>/g, "");

    expect(html).toContain(
      "再レビュー指摘への返信を受けて自動でもう一度レビューしました。前のレビューの版は 0123456 です。自動の再レビューはあと 1 回までです。",
    );
  });

  test("tells that the limit of the automatic re-reviews was reached", () => {
    expect(
      render(REPORT, {
        ...POSTED,
        trigger: "reply",
        rereviewsLeft: 0,
      }),
    ).toContain("上限の 3 回に達しました");
  });

  test("tells that adding the label again started the re-review", () => {
    expect(render(REPORT, { ...POSTED, trigger: "relabel" })).toContain(
      "ラベルの付け直しを受けてもう一度レビューしました。",
    );
  });

  test("tells the places that were read of a read-only review", () => {
    expect(render(REPORT, POSTED)).toContain(
      "作業のフォルダの中だけです。読み出しは 4 回でした。",
    );
  });

  test("leaves the places that were read out of a review that ran the code", () => {
    expect(render(REPORT, { ...POSTED, readsCheck: null })).not.toContain(
      "読んだ場所",
    );
  });
});

type Props = {
  report: ReviewReport;
  reviewPost: ReviewPostView | null;
  postAction?: ReactNode;
};

// 親が描き直されたとき、React が、再び組み立てるかを決めるのに呼ぶ関数。
function compareProps(before: Props, after: Props): boolean {
  const compare: unknown = Reflect.get(ReviewResultView, "compare");
  if (typeof compare !== "function") {
    throw new Error("ReviewResultView is not memo");
  }
  return compare(before, after) === true;
}

describe("ReviewResultView re-rendering", () => {
  test("is a memo component, so that a parent that renders again does not build it again", () => {
    expect(Reflect.get(ReviewResultView, "$$typeof")).toBe(
      Symbol.for("react.memo"),
    );
  });

  test("is not built again for a copy of the same report that a reload makes", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: null },
        {
          report: structuredClone(REPORT),
          reviewPost: null,
        },
      ),
    ).toBe(true);
  });

  test("is built again for a different report", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: null },
        {
          report: { ...REPORT, summary: "Another" },
          reviewPost: null,
        },
      ),
    ).toBe(false);
  });

  test("is not built again for a copy of the same posting", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED },
        {
          report: REPORT,
          reviewPost: structuredClone(POSTED),
        },
      ),
    ).toBe(true);
  });

  test("is built again when the action of the posting changes", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, postAction: null },
        { report: REPORT, reviewPost: POSTED, postAction: <button /> },
      ),
    ).toBe(false);
  });

  test("is built again when the posting changes", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: null },
        { report: REPORT, reviewPost: POSTED },
      ),
    ).toBe(false);
  });
});

describe("the state of a finding", () => {
  function fixText(findingFixes: Run["findingFixes"]): string {
    return render(REPORT, null, findingFixes).replaceAll(/<[^>]*>/g, "");
  }

  test.each([
    ["fixing", "修正中"],
    ["fixed", "修正済み"],
    ["failed", "修正に失敗"],
  ] as const)("is shown after the finding label (%s)", (status, label) => {
    expect(fixText([{ index: 0, status }])).toContain(`IMO·、${label}`);
  });

  test.each([
    ["declined", "見送り"],
    ["answered", "回答済み"],
  ] as const)("is shown after the finding label (%s)", (status, label) => {
    expect(fixText([{ index: 0, status, reply: "x" }])).toContain(
      `IMO·、${label}`,
    );
  });

  test("is shown only for the finding that has one", () => {
    const markup = render(REPORT, null, [{ index: 1, status: "fixed" }]);

    expect(markup.split("修正済み")).toHaveLength(2);
  });

  test("is not shown for a finding that was not handed off", () => {
    expect(fixText([])).not.toContain("修正");
  });

  test("shows the reason that the agent wrote for declining", () => {
    expect(
      fixText([{ index: 0, status: "declined", reply: "Already fixed." }]),
    ).toContain("見送りの理由Already fixed.");
  });

  test("shows the answer that the agent wrote under its own caption", () => {
    expect(
      fixText([{ index: 0, status: "answered", reply: "On purpose." }]),
    ).toContain("回答On purpose.");
  });

  test("does not call an answer a reason", () => {
    expect(
      fixText([{ index: 0, status: "answered", reply: "On purpose." }]),
    ).not.toContain("見送りの理由");
  });

  test("shows no reason for a finding that was not declined", () => {
    expect(fixText([{ index: 0, status: "fixed" }])).not.toContain(
      "見送りの理由",
    );
  });

  test("does not make a link of a reason", () => {
    const markup = render(REPORT, null, [
      {
        index: 0,
        status: "declined",
        reply: "See [the docs](https://example.com).",
      },
    ]);

    expect(markup).not.toContain("<a ");
  });
});

// 縮めた一覧(GitHub に送られたレビュー)。
describe("the action of the posting", () => {
  const ASK = <button type="button">GitHub に投稿する</button>;
  const NOT_POSTED: ReviewPostView = {
    ...POSTED,
    enabled: false,
    requestable: true,
    post: null,
  };

  test("is put in the row of the posting", () => {
    expect(render(REPORT, NOT_POSTED, [], { postAction: ASK })).toContain(
      "GitHub に投稿する",
    );
  });

  test("is not shown when there is none", () => {
    expect(render(REPORT, NOT_POSTED)).not.toContain("GitHub に投稿する");
  });

  test("follows the sentence that says why the review was not written", () => {
    expect(
      render(REPORT, NOT_POSTED, [], { postAction: ASK }).replaceAll(
        /<[^>]*>/g,
        "",
      ),
    ).toContain("「レビューの投稿」が切れています。GitHub に投稿する");
  });

  test("is not shown without the row of the posting", () => {
    expect(render(REPORT, null, [], { postAction: ASK })).not.toContain(
      "GitHub に投稿する",
    );
  });
});
