import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type DefectAction,
  type DefectButtonProps,
  ReportView,
} from "@/client/features/work-items/components/report-view";
import type { ReportData } from "@/client/features/work-items/lib/investigation-result";

const REPORT: ReportData = {
  overview: "何を調べたか。",
  conclusion: "答え。",
  confidence: "medium",
  confidenceReason: "読んだが、動かしていない。",
  findings: [
    { title: "調査1", body: "本文1", references: ["src/a.ts:1"] },
    { title: "調査2 の `foo()`", body: "本文2", references: [] },
  ],
  scope: ["範囲1"],
  unverified: ["未確認1"],
  nextSteps: ["次の一手1"],
  unstructured: false,
  truncated: false,
};

function render(report: ReportData): string {
  return renderToStaticMarkup(<ReportView report={report} />);
}

// 見出しを、段と読む文字の並びにする。文節の切れ目の印と、名前の印は、文字だけにする。
function headings(report: ReportData): string[] {
  return [...render(report).matchAll(/<h([1-6])[^>]*>(.*?)<\/h\1>/g)].map(
    (match) => `h${match[1]}:${(match[2] ?? "").replaceAll(/<[^>]*>/g, "")}`,
  );
}

describe("ReportView headings", () => {
  test("puts the three chapters on the second level and the rest on the third", () => {
    expect(headings(REPORT)).toEqual([
      "h2:概要",
      "h3:調べた範囲",
      "h2:結論",
      "h3:確かめていないこと",
      "h3:次の一手",
      "h2:調査内容",
      "h3:調査1",
      "h3:調査2 の foo()",
    ]);
  });

  test("never names a chapter after the evidence", () => {
    expect(render(REPORT)).not.toContain("根拠");
  });

  test("leaves out the sub-sections without items", () => {
    expect(
      headings({ ...REPORT, scope: [], unverified: [], nextSteps: [] }),
    ).toEqual([
      "h2:概要",
      "h2:結論",
      "h2:調査内容",
      "h3:調査1",
      "h3:調査2 の foo()",
    ]);
  });

  test("leaves out the chapter of the findings when there are none", () => {
    expect(headings({ ...REPORT, findings: [] })).not.toContain("h2:調査内容");
  });

  test("leaves out the chapter of the overview when there is neither an overview nor a scope", () => {
    expect(headings({ ...REPORT, overview: null, scope: [] })[0]).toBe(
      "h2:結論",
    );
  });

  test("keeps the chapter of the overview for a scope without an overview", () => {
    expect(headings({ ...REPORT, overview: null })[0]).toBe("h2:概要");
  });

  test("starts the headings of a finding body at the fourth level", () => {
    expect(
      headings({
        ...REPORT,
        findings: [
          { title: "調査1", body: "# 見出し\n\n## 次", references: [] },
        ],
      }),
    ).toEqual(expect.arrayContaining(["h4:見出し", "h5:次"]));
  });

  test("starts the headings of a finding body without a title at the third level", () => {
    expect(
      headings({
        ...REPORT,
        findings: [{ title: "", body: "# 見出し", references: [] }],
      }),
    ).toContain("h3:見出し");
  });

  test("makes no heading for a finding without a title", () => {
    expect(
      headings({
        ...REPORT,
        findings: [{ title: "", body: "本文", references: [] }],
      }).slice(-1),
    ).toEqual(["h2:調査内容"]);
  });

  test("starts the headings of the conclusion at the third level", () => {
    expect(headings({ ...REPORT, conclusion: "# 見出し" })).toContain(
      "h3:見出し",
    );
  });

  test("puts no chapter in an unstructured report and starts its headings at the second level", () => {
    expect(
      headings({
        ...REPORT,
        overview: null,
        conclusion: "# 見出し\n\n本文",
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: true,
      }),
    ).toEqual(["h2:見出し"]);
  });
});

describe("ReportView ids", () => {
  test.each([
    "report-overview",
    "report-scope",
    "report-conclusion",
    "report-unverified",
    "report-next-steps",
    "report-findings",
    "report-finding-0",
    "report-finding-1",
  ])("gives a heading the id %s", (id) => {
    expect(render(REPORT)).toContain(`id="${id}"`);
  });

  test("makes the headings able to take the focus from the outline", () => {
    expect(render(REPORT)).toContain('id="report-conclusion" tabindex="-1"');
  });

  test("makes no id from the text of the agent", () => {
    expect(
      render({
        ...REPORT,
        findings: [{ title: "My Title", body: "b", references: [] }],
      }),
    ).not.toContain("my-title");
  });
});

describe("ReportView body", () => {
  test("puts the confidence line right under the conclusion", () => {
    expect(render(REPORT)).toMatch(
      /答え。<\/p><\/div><p class="[^"]*">.*確信度/,
    );
  });

  test("sets the confidence alone, with no dot, when there is no reason", () => {
    expect(render({ ...REPORT, confidenceReason: null })).toMatch(
      /確信度: 中<\/span><\/p>/,
    );
  });

  test("sets no confidence line when there is no confidence", () => {
    expect(
      render({ ...REPORT, confidence: null, confidenceReason: "理由だけ" }),
    ).not.toContain("確信度");
  });

  test("keeps the references of a finding under its body", () => {
    expect(render(REPORT)).toMatch(/本文1.*aria-label="参照"/);
  });

  test("sets the references small and in code", () => {
    expect(render(REPORT)).toContain("font-mono text-xs/5");
  });

  test("makes no link", () => {
    expect(render(REPORT)).not.toMatch(/<a[\s>]/);
  });

  test("says that the report was cut at the very end", () => {
    expect(render({ ...REPORT, truncated: true })).toMatch(
      /長いため一部を省いています。<\/p><\/div>$/,
    );
  });

  test("says nothing about a cut when the report was not cut", () => {
    expect(render(REPORT)).not.toContain("長いため");
  });

  test("sets the confidence line at the size of the body", () => {
    expect(render(REPORT)).not.toContain("text-sm");
  });
});

const SOURCE = {
  originId: "origin",
  auditNumber: 12,
  productId: "p1",
  repository: "acme/web",
};

// 渡された値だけを文字にする、見分けるための代わりのボタン。
function FakeButton({ findingNumber, describedBy }: DefectButtonProps) {
  return <p>{`足す:${findingNumber}:${describedBy}`}</p>;
}

const DEFECT: DefectAction = { source: SOURCE, Button: FakeButton };

describe("ReportView defect action", () => {
  function findingToFix(target: string) {
    return {
      title: "【中】境界が抜けている",
      body: `防げた段: 実装\n直す所: ${target}\n改善案: なし\n\n本文`,
      references: [],
    };
  }
  const AUDIT_REPORT: ReportData = {
    ...REPORT,
    findings: [
      findingToFix("ファクトリーの仕組み"),
      findingToFix("プロダクトのコード"),
    ],
  };

  test("puts the action only after the findings in the code of the product", () => {
    const markup = renderToStaticMarkup(
      <ReportView report={AUDIT_REPORT} defect={DEFECT} />,
    );

    expect(markup.match(/足す:[^<]*/g)).toEqual(["足す:2:report-finding-1"]);
  });

  test("puts no action when the report is not an audit with an origin item", () => {
    expect(render(AUDIT_REPORT)).not.toContain("足す:");
  });
});

// 親が描き直されたとき、React が、再び組み立てるかを決めるのに呼ぶ関数。
function compareProps(
  before: { report: ReportData; defect?: DefectAction },
  after: { report: ReportData; defect?: DefectAction },
): boolean {
  const compare: unknown = Reflect.get(ReportView, "compare");
  if (typeof compare !== "function") throw new Error("ReportView is not memo");
  return compare(before, after) === true;
}

describe("ReportView re-rendering", () => {
  test("is a memo component, so that a parent that renders again does not build the Markdown again", () => {
    expect(Reflect.get(ReportView, "$$typeof")).toBe(Symbol.for("react.memo"));
  });

  test("is not built again for the same report", () => {
    expect(compareProps({ report: REPORT }, { report: REPORT })).toBe(true);
  });

  test("is not built again for a copy of the same report that a reload makes", () => {
    expect(
      compareProps({ report: REPORT }, { report: structuredClone(REPORT) }),
    ).toBe(true);
  });

  test("is built again when the defect action appears", () => {
    expect(
      compareProps({ report: REPORT }, { report: REPORT, defect: DEFECT }),
    ).toBe(false);
  });

  test("is not built again for the same source of defects that a reload makes", () => {
    expect(
      compareProps(
        { report: REPORT, defect: DEFECT },
        { report: REPORT, defect: { ...DEFECT, source: { ...SOURCE } } },
      ),
    ).toBe(true);
  });

  test("is built again for a different report", () => {
    expect(
      compareProps(
        { report: REPORT },
        { report: { ...REPORT, conclusion: "別" } },
      ),
    ).toBe(false);
  });
});
