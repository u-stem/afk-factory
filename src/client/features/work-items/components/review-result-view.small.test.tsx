import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport } from "@/shared/api-types";

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      severity: "major",
      title: "Reads the cache twice",
      body: "The second read can see a stale value.\nUse one read.",
    },
    {
      path: "docs/cache.md",
      line: null,
      severity: "minor",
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

const PULL_REQUEST = {
  repository: "acme/blog",
  number: 31,
  url: "https://github.com/acme/blog/pull/31",
};

function render(
  report: ReviewReport,
  pullRequest: typeof PULL_REQUEST | null = PULL_REQUEST,
): string {
  return renderToStaticMarkup(
    <ReviewResultView report={report} pullRequest={pullRequest} />,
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

  test("names the severity of a finding in words", () => {
    expect(render(REPORT)).toContain("重要");
  });

  test("shows the body of a finding as plain text that keeps its line breaks", () => {
    expect(render(REPORT)).toContain("whitespace-pre-wrap");
  });

  test("does not read a finding as Markdown", () => {
    const html = render({
      ...REPORT,
      findings: [
        {
          path: "a.ts",
          line: 1,
          severity: "minor",
          title: "t",
          body: "[link](https://example.com) and **bold**",
        },
      ],
    });

    expect(html).toContain("[link](https://example.com) and **bold**");
  });

  test("shows the mode of a read-only review", () => {
    expect(render(REPORT)).toContain(
      "コードは動かしていません。この PR は、読むだけにしています。",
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

  test("links the pull request", () => {
    expect(render(REPORT)).toContain(
      'href="https://github.com/acme/blog/pull/31"',
    );
  });

  test("leaves the link out without a pull request", () => {
    expect(render(REPORT, null)).not.toContain("github.com");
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
      "長いため、一部を省いています。",
    );
  });

  test("tells that nothing was written to GitHub", () => {
    expect(render(REPORT)).toContain("GitHub には書いていません。");
  });
});

type Props = {
  report: ReviewReport;
  pullRequest: typeof PULL_REQUEST | null;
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
        { report: REPORT, pullRequest: PULL_REQUEST },
        { report: structuredClone(REPORT), pullRequest: PULL_REQUEST },
      ),
    ).toBe(true);
  });

  test("is built again for a different report", () => {
    expect(
      compareProps(
        { report: REPORT, pullRequest: PULL_REQUEST },
        {
          report: { ...REPORT, summary: "Another" },
          pullRequest: PULL_REQUEST,
        },
      ),
    ).toBe(false);
  });

  test("is built again for another pull request", () => {
    expect(
      compareProps(
        { report: REPORT, pullRequest: PULL_REQUEST },
        { report: REPORT, pullRequest: null },
      ),
    ).toBe(false);
  });
});
