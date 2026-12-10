import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Outline } from "@/client/components/outline";
import { outlineItemsOf } from "@/client/features/work-items/components/report-outline-items";
import {
  type ReportData,
  reportLayoutOf,
} from "@/client/features/work-items/lib/investigation-result";
import { reportOutlineOf } from "@/client/features/work-items/lib/report-outline";

const REPORT: ReportData = {
  overview: "概要",
  conclusion: "結論",
  confidence: "medium",
  confidenceReason: "理由",
  findings: [
    { title: "調査 `foo()` と <b>x</b>", body: "本文", references: [] },
    { title: "[外へ](https://example.com/)", body: "本文", references: [] },
  ],
  scope: ["範囲"],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

function outline(report: ReportData = REPORT): string {
  return renderToStaticMarkup(
    <Outline
      items={outlineItemsOf(reportOutlineOf(reportLayoutOf(report)))}
      current={null}
      onSelect={() => undefined}
    />,
  );
}

describe("the outline of a report", () => {
  test("is a navigation named after the contents", () => {
    expect(outline()).toMatch(/<nav aria-labelledby="[^"]+"/);
  });

  test("shows the small title that names the navigation", () => {
    expect(outline()).toMatch(/<p id="[^"]+"[^>]*>目次<\/p>/);
  });

  test("lists an entry for every heading", () => {
    expect([...outline().matchAll(/<button/g)].length).toBe(
      reportOutlineOf(reportLayoutOf(REPORT)).length,
    );
  });

  test("has no link, so that nothing in it leads to the outside", () => {
    expect(outline()).not.toMatch(/<a[\s>]|href=/);
  });

  test("shows the title of a finding as plain text, not as markup", () => {
    expect(outline()).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  test("shows the address of a link in the title of a finding as text", () => {
    expect(outline()).toContain("[外へ](https://example.com/)");
  });

  test("shows a name in backticks in the code font", () => {
    expect(outline()).toContain(
      '<code class="font-mono text-[12px]">foo()</code>',
    );
  });

  test("truncates a long entry on one line", () => {
    expect(outline()).toContain("min-w-0 truncate");
  });
});
