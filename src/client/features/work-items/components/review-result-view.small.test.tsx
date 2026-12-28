import { describe, expect, test } from "bun:test";

import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport, Run } from "@/shared/api-types";
import { reviewIsOnGithub } from "@/shared/review-post-text";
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
      depth: null,
      aspect: null,
      title: "Reads the cache twice",
      body: "The second read can see a stale value.\nUse one read.",
      checked: [],
    },
    {
      path: "docs/cache.md",
      line: null,
      label: "nits",
      depth: null,
      aspect: null,
      title: "",
      body: "The page does not mention the cache.",
      checked: [],
    },
  ],
  unverified: ["The tests were not run"],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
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
  reviewOn: true,
  threadResolves: [],
  readsCheck: "confined",
  readCount: 4,
  unreadFiles: null,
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
  options: {
    readonly open?: ReadonlySet<number>;
    readonly postAction?: ReactNode;
    /** 縮めるか。省くと、送った投稿(`reviewIsOnGithub`)のときだけ縮める。 */
    readonly compact?: boolean;
    /** 「やり直す」を押せるか。省くと、押せない画面(完了のタスク)にする。 */
    readonly canRetry?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    <ReviewResultView
      report={report}
      reviewPost={reviewPost}
      findingFixes={findingFixes}
      compact={options.compact ?? reviewIsOnGithub(reviewPost)}
      openFindings={options.open ?? new Set()}
      onToggleFinding={() => {}}
      postAction={options.postAction ?? null}
      canRetry={options.canRetry ?? false}
    />,
  );
}

// 折り返しの印(`<wbr>`)などを除いた、読む文字。
function text(report: ReviewReport): string {
  return render(report).replaceAll(/<[^>]*>/g, "");
}

// 読む文字。折り返しの印などの要素を除く。
function textOf(html: string): string {
  return html.replaceAll(/<[^>]*>/g, "");
}

// 見出しを、段と読む文字の並びにする。
function headings(
  report: ReviewReport,
  reviewPost: ReviewPostView | null = null,
  open: ReadonlySet<number> = new Set(),
): string[] {
  return [
    ...render(report, reviewPost, [], { open }).matchAll(
      /<h([1-6])[^>]*>(.*?)<\/h\1>/g,
    ),
  ].map(
    (match) => `h${match[1]}:${(match[2] ?? "").replaceAll(/<[^>]*>/g, "")}`,
  );
}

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
            depth: null,
            aspect: null,
            title: "Split it",
            body: "Too much.",
            checked: [],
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
          depth: null,
          aspect: null,
          title: "t",
          body: "A **bold** word and `code`.\n\n- one\n- two",
          checked: [],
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
          depth: null,
          aspect: null,
          title: "t",
          body: "- one\n- two",
          checked: [],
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
          depth: null,
          aspect: null,
          title: "t",
          body: "[link](https://evil.example/x)",
          checked: [],
        },
      ],
    });

    expect(html).not.toContain('href="https://evil.example/x"');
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

  test("puts what was checked after what was not", () => {
    expect(headings({ ...REPORT, checked: ["C"] }).slice(-2)).toEqual([
      "h2:確かめていないこと",
      "h2:確かめたこと",
    ]);
  });

  test("leaves out what was checked once the review is on GitHub", () => {
    expect(textOf(render({ ...REPORT, checked: ["C"] }, POSTED))).not.toContain(
      "確かめたこと",
    );
  });

  test("shows what was checked for a finding", () => {
    const findings = REPORT.findings.map((finding) => ({
      ...finding,
      checked: ["Broke it"],
    }));

    expect(textOf(render({ ...REPORT, findings }))).toContain(
      "確かめたことBroke it",
    );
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

  test("shows nothing of the mode, which is in the review on GitHub", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain("コードは動かして");
  });

  test("shows nothing of the reviewed commit, which is in the review on GitHub", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain("0123456");
  });

  test("does not show the reason why the code was not run", () => {
    expect(
      render(
        {
          ...REPORT,
          mode: "executing",
          outcome: "stopped",
          stopReason: "The build script is odd.",
        },
        POSTED,
      ),
    ).not.toContain("The build script is odd.");
  });

  test("shows nothing of the posting once it is on GitHub", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain(
      "GitHub に送りました。",
    );
  });

  test("does not link the review that was written", () => {
    expect(render(REPORT, POSTED)).not.toContain("pullrequestreview");
  });

  test("does not tell that the status was set", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain("コミットステータス");
  });

  test("tells that the status could not be set", () => {
    expect(textOf(render(REPORT, postedWith({ status: "failed" })))).toContain(
      "コミットステータスは付けられませんでした。",
    );
  });

  test("tells that the findings were put into the body", () => {
    expect(
      textOf(render(REPORT, postedWith({ reason: "body_only" }))),
    ).toContain("指摘は本文にまとめました。");
  });

  test("tells that a request made the review written later", () => {
    expect(
      textOf(render(REPORT, { ...postedWith({}), requested: true })),
    ).toContain("頼まれて、あとから書きました。");
  });

  test("links a draft, which is not on GitHub yet as a sent review", () => {
    expect(
      render(REPORT, postedWith({ state: "posted_draft", draft: true })),
    ).toContain(
      'href="https://github.com/acme/blog/pull/31#pullrequestreview-9"',
    );
  });

  test("tells that nothing was written while the posting is off", () => {
    expect(
      textOf(render(REPORT, { ...POSTED, enabled: false, post: null })),
    ).toContain(
      "GitHub には書いていません。「レビューの投稿」が切れています。",
    );
  });

  test("breaks the sentences of the posting only between phrases", () => {
    expect(render(REPORT, { ...POSTED, enabled: false, post: null })).toContain(
      "[word-break:keep-all]",
    );
  });

  test("lists the files whose diff the review did not read", () => {
    const html = render(REPORT, { ...POSTED, unreadFiles: ["src/a.ts"] });

    expect([
      textOf(html).includes(
        "PR で変わったファイルのうち1件の差分を読んでいません。",
      ),
      html.includes('aria-label="差分を読まなかったファイル"'),
      textOf(html).includes("src/a.ts"),
    ]).toEqual([true, true, true]);
  });

  test("counts the files beyond the listed ones", () => {
    const files = Array.from({ length: 32 }, (_, index) => `f${index}.ts`);

    expect(textOf(render(REPORT, { ...POSTED, unreadFiles: files }))).toContain(
      "ほか2件",
    );
  });

  test("lists no file when the review read every diff", () => {
    expect(render(REPORT, { ...POSTED, unreadFiles: [] })).not.toContain(
      "差分を読まなかったファイル",
    );
  });

  test("breaks the note of the places that were read only between phrases", () => {
    expect(render(REPORT, { ...POSTED, readsCheck: "outside" })).toContain(
      "[word-break:keep-all]",
    );
  });

  test("does not tell to press the retry button of a completed item", () => {
    expect(
      textOf(render(REPORT, postedWith({ state: "discarded" }))),
    ).not.toContain("「やり直す」");
  });

  test("tells to press the retry button when the item has it", () => {
    expect(
      textOf(
        render(REPORT, postedWith({ state: "discarded" }), [], {
          canRetry: true,
        }),
      ),
    ).toContain("「やり直す」でもう一度レビューできます。");
  });

  test("tells a place that was not confirmed once, in the sentence of the held post", () => {
    expect(
      textOf(
        render(REPORT, {
          ...postedWith({ state: "held", reason: "reads_unconfirmed" }),
          readsCheck: "unconfirmed",
        }),
      ).match(/確かめきれませんでした/g),
    ).toHaveLength(1);
  });

  test("still tells the places that were read when the post was held for another reason", () => {
    expect(
      textOf(
        render(REPORT, {
          ...postedWith({ state: "held", reason: "leak_found" }),
          readsCheck: "outside",
        }),
      ),
    ).toContain("作業のフォルダの外を読んだ読み出しがあります。");
  });

  test("shows nothing of a re-review, which the status of the runs tells", () => {
    expect(
      textOf(
        render(REPORT, {
          ...POSTED,
          trigger: "reply",
          followsHeadSha: "0123456789abcdef0123456789abcdef01234567",
        }),
      ),
    ).not.toContain("再レビュー");
  });

  test("shows nothing of the places that were read when they were inside the folder", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain("読み出し");
  });

  test("tells that a place outside the folder was read", () => {
    expect(
      textOf(render(REPORT, { ...POSTED, readsCheck: "outside" })),
    ).toContain("作業のフォルダの外を読んだ読み出しがあります。");
  });

  test("shows nothing of the places for a review that ran the code", () => {
    expect(
      textOf(render(REPORT, { ...POSTED, readsCheck: null })),
    ).not.toContain("読んだ場所");
  });
});

type Props = {
  report: ReviewReport;
  reviewPost: ReviewPostView | null;
  compact?: boolean;
  openFindings?: ReadonlySet<number>;
  onToggleFinding?: (index: number) => void;
  postAction?: ReactNode;
  canRetry?: boolean;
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

  test("is built again when the layout changes", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, compact: false },
        { report: REPORT, reviewPost: POSTED, compact: true },
      ),
    ).toBe(false);
  });

  test("is built again when a finding is opened", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, openFindings: new Set() },
        { report: REPORT, reviewPost: POSTED, openFindings: new Set([0]) },
      ),
    ).toBe(false);
  });

  test("is not built again for the same open findings", () => {
    const open = new Set([0]);

    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, openFindings: open },
        { report: REPORT, reviewPost: POSTED, openFindings: open },
      ),
    ).toBe(true);
  });

  test("is built again when the function that toggles a finding changes", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, onToggleFinding: () => {} },
        { report: REPORT, reviewPost: POSTED, onToggleFinding: () => {} },
      ),
    ).toBe(false);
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

  test("is built again when the item can be retried", () => {
    expect(
      compareProps(
        { report: REPORT, reviewPost: POSTED, canRetry: false },
        { report: REPORT, reviewPost: POSTED, canRetry: true },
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
// 本文のない指摘。
const BODYLESS: ReviewReport["findings"][number] = {
  path: "src/cache.ts",
  line: 12,
  label: "imo",
  depth: null,
  aspect: null,
  title: "Reads the cache twice",
  body: "",
  checked: [],
};

describe("the review that is on GitHub", () => {
  const FIXES_DECLINED: Run["findingFixes"] = [
    { index: 0, status: "declined", reply: "Already fixed." },
  ];

  function headingsOf(html: string): string[] {
    return [...html.matchAll(/<h([1-6])[^>]*>(.*?)<\/h\1>/g)].map(
      (match) => `h${match[1]}:${textOf(match[2] ?? "")}`,
    );
  }

  test("leaves out the summary", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain(REPORT.summary);
  });

  test("leaves out the chapter of the summary", () => {
    expect(headingsOf(render(REPORT, POSTED))).not.toContain("h2:概要");
  });

  test("leaves out what was not checked", () => {
    expect(textOf(render(REPORT, POSTED))).not.toContain("確かめていないこと");
  });

  test("lists a finding on one row with its place, label and title", () => {
    expect(textOf(render(REPORT, POSTED))).toContain(
      "src/cache.ts:12·、IMOReads the cache twice",
    );
  });

  test("makes the row of a finding a heading with a button in it", () => {
    expect(headingsOf(render(REPORT, POSTED))).toContain(
      "h3:·src/cache.ts:12·、IMOReads the cache twice",
    );
  });

  test("hides the body of a finding by default", () => {
    expect(render(REPORT, POSTED)).not.toContain("The second read can see");
  });

  test("tells that the row is closed", () => {
    expect(render(REPORT, POSTED)).toContain('aria-expanded="false"');
  });

  test("shows the body of a finding that is open", () => {
    expect(
      textOf(render(REPORT, POSTED, [], { open: new Set([0]) })),
    ).toContain("The second read can see a stale value.");
  });

  test("tells that the row is open", () => {
    expect(render(REPORT, POSTED, [], { open: new Set([0]) })).toContain(
      'aria-expanded="true"',
    );
  });

  test("opens only the row that was asked", () => {
    expect(
      render(REPORT, POSTED, [], { open: new Set([0]) }).split(
        'aria-expanded="true"',
      ),
    ).toHaveLength(2);
  });

  test("points the button at the place that the body opens in", () => {
    const html = render(REPORT, POSTED);
    const id = /aria-controls="([^"]+)"/.exec(html)?.[1] ?? "";

    expect(html).toContain(`id="${id}"`);
  });

  test("makes a finding without a body a row that does not open", () => {
    expect(render({ ...REPORT, findings: [BODYLESS] }, POSTED)).not.toContain(
      "<button",
    );
  });

  test("shows the status of a finding that was declined on the closed row", () => {
    expect(textOf(render(REPORT, POSTED, FIXES_DECLINED))).toContain(
      "IMO·、見送り",
    );
  });

  test("hides the reply of a finding that was declined while the row is closed", () => {
    expect(render(REPORT, POSTED, FIXES_DECLINED)).not.toContain(
      "Already fixed.",
    );
  });

  test("shows the reply of a finding that was declined when the row is open", () => {
    expect(
      textOf(render(REPORT, POSTED, FIXES_DECLINED, { open: new Set([0]) })),
    ).toContain("見送りの理由Already fixed.");
  });

  test("opens a finding that has no body but has a reply", () => {
    expect(
      render({ ...REPORT, findings: [BODYLESS] }, POSTED, FIXES_DECLINED),
    ).toContain("<button");
  });

  test("shows the status of a finding that was answered on the closed row", () => {
    expect(
      textOf(
        render(REPORT, POSTED, [
          { index: 0, status: "answered", reply: "On purpose." },
        ]),
      ),
    ).toContain("IMO·、回答済み");
  });

  test("tells that there is no finding", () => {
    expect(render({ ...REPORT, findings: [] }, POSTED)).toContain(
      "指摘はありません。",
    );
  });

  test("leaves the findings out of an unstructured report", () => {
    expect(
      headingsOf(render({ ...REPORT, unstructured: true }, POSTED)),
    ).toEqual([]);
  });

  test("says when the report is cut short", () => {
    expect(textOf(render({ ...REPORT, truncated: true }, POSTED))).toContain(
      "長いため一部を省いています。",
    );
  });
});

// 送った投稿に、変えた欄だけを重ねた、投稿の状態。
function postedWith(
  overrides: Partial<NonNullable<ReviewPostView["post"]>>,
): ReviewPostView {
  return {
    ...POSTED,
    post: {
      state: "posted",
      reason: null,
      attempts: 1,
      final: false,
      unwatched: false,
      url: "https://github.com/acme/blog/pull/31#pullrequestreview-9",
      draft: false,
      status: null,
      updatedAt: "2026-12-10T00:00:00.000Z",
      ...overrides,
    },
  };
}

// 縮めない場合。GitHub に送られていないレビューは、すべてを出す。
const NOT_ON_GITHUB: readonly (readonly [string, ReviewPostView | null])[] = [
  ["a review without a record", null],
  ["a draft", postedWith({ state: "posted_draft", draft: true })],
  [
    "a review that was held",
    postedWith({ state: "held", reason: "leak_found" }),
  ],
  ["a review that failed", postedWith({ state: "failed", reason: "rejected" })],
  [
    "a review that was skipped",
    postedWith({ state: "skipped", reason: "before_enabled" }),
  ],
];

describe.each(NOT_ON_GITHUB)("%s", (_name, reviewPost) => {
  test("shows everything: the summary", () => {
    expect(textOf(render(REPORT, reviewPost))).toContain(REPORT.summary);
  });

  test("shows everything: what was not checked", () => {
    expect(textOf(render(REPORT, reviewPost))).toContain("確かめていないこと");
  });

  test("shows everything: the body of a finding", () => {
    expect(textOf(render(REPORT, reviewPost))).toContain(
      "The second read can see a stale value.",
    );
  });

  test("shows the findings as headings, not as rows that open", () => {
    expect(render(REPORT, reviewPost)).not.toContain("<button");
  });
});

// 開く矢印。lucide の `ChevronRightIcon` の印である。
const CHEVRON = "lucide-chevron-right";

describe("the layout that the caller chose", () => {
  test("shows the full report of a review that was sent when the caller does not shrink it", () => {
    expect(textOf(render(REPORT, POSTED, [], { compact: false }))).toContain(
      REPORT.summary,
    );
  });

  test("shows the list of a review that was not sent when the caller shrinks it", () => {
    expect(textOf(render(REPORT, null, [], { compact: true }))).not.toContain(
      REPORT.summary,
    );
  });

  test("says how far a must was checked", () => {
    const guessed: ReviewReport = {
      ...REPORT,
      findings: REPORT.findings.map((finding) => ({
        ...finding,
        label: "must",
        depth: "guessed",
      })),
    };

    expect(textOf(render(guessed, null))).toMatch(/MUST[^]*推測/);
  });
});

describe("the arrow of a row", () => {
  test("is shown on a row that opens, without a hover", () => {
    expect(render(REPORT, POSTED)).toContain(CHEVRON);
  });

  test("is shown on every row that opens", () => {
    expect(render(REPORT, POSTED).split(CHEVRON)).toHaveLength(3);
  });

  test("is not shown on a row with nothing to open", () => {
    expect(render({ ...REPORT, findings: [BODYLESS] }, POSTED)).not.toContain(
      CHEVRON,
    );
  });

  test("is not hidden until a hover", () => {
    expect(render(REPORT, POSTED)).not.toContain("opacity-0");
  });
});

describe("the headings in the body of a finding of the shrunk list", () => {
  const WITH_HEADING: ReviewReport["findings"][number] = {
    ...BODYLESS,
    body: "## Detail\n\ntext",
  };

  test.each([
    ["with a title", "Reads twice"],
    ["without a title", ""],
  ])("start at the fourth level (%s)", (_name, title) => {
    expect(
      headings(
        { ...REPORT, findings: [{ ...WITH_HEADING, title }] },
        POSTED,
        new Set([0]),
      ),
    ).toContain("h4:Detail");
  });
});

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
});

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

describe("pressing a row of a finding", () => {
  test("tells which finding was pressed", () => {
    const pressed: number[] = [];
    const inner: unknown = Reflect.get(ReviewResultView, "type");
    if (typeof inner !== "function") throw new Error("not memo");
    const tree: unknown = inner({
      report: REPORT,
      reviewPost: POSTED,
      findingFixes: [],
      compact: true,
      openFindings: new Set<number>(),
      onToggleFinding: (index: number) => pressed.push(index),
      postAction: null,
    });
    const rows = collect(tree, (props) => "onToggle" in props);
    const onToggle =
      rows[1] === undefined ? undefined : propsOf(rows[1]).onToggle;
    if (typeof onToggle === "function") onToggle();

    expect(pressed).toEqual([1]);
  });
});
