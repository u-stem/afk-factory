import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PatternFlow } from "@/client/features/work-items/components/pattern-flow";
import type { FlowPattern } from "@/shared/flow-pattern";

function render(pattern: FlowPattern): string {
  return renderToStaticMarkup(
    <PatternFlow kind="feature" pattern={pattern} id="flow" />,
  );
}

// 開きタグを、`data-pattern` の値で見つけて返す。
function listTagOf(html: string, pattern: FlowPattern): string {
  return (
    new RegExp(`<ol\\b[^>]*data-pattern="${pattern}"[^>]*>`).exec(html)?.[0] ??
    ""
  );
}

// 項目の名前を、先頭から順に取り出す。矢印は、文字を持たないので、数えない。
function itemTextsOf(html: string, pattern: FlowPattern): readonly string[] {
  const list = new RegExp(
    `<ol\\b[^>]*data-pattern="${pattern}"[^>]*>(.*?)</ol>`,
  ).exec(html)?.[1];
  return [...(list ?? "").matchAll(/<li\b[^>]*>(.*?)<\/li>/g)].map(
    (match) => match[1]?.replace(/<[^>]*>/g, "") ?? "",
  );
}

describe("PatternFlow", () => {
  test("shows the flow of the chosen pattern, stages and gates in order", () => {
    expect(itemTextsOf(render("design_first"), "design_first")).toEqual([
      "準備",
      "設計",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("shows the requirements and then the approval for the requirements-first pattern", () => {
    expect(
      itemTextsOf(render("requirements_first"), "requirements_first"),
    ).toEqual([
      "準備",
      "要件",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("shows an approval after each document for the pattern that has both", () => {
    expect(
      itemTextsOf(
        render("requirements_design_first"),
        "requirements_design_first",
      ),
    ).toEqual([
      "準備",
      "要件",
      "人の承認",
      "設計",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("keeps the flows of the other patterns in the layout so the height does not change", () => {
    expect(itemTextsOf(render("design_first"), "implementation")).toEqual([
      "準備",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("hides the flows that are not chosen", () => {
    expect(listTagOf(render("design_first"), "implementation")).toContain(
      "invisible",
    );
  });

  test("shows the flow that is chosen", () => {
    expect(listTagOf(render("design_first"), "design_first")).not.toContain(
      "invisible",
    );
  });

  test("keeps the lists out of the reading order", () => {
    expect(listTagOf(render("design_first"), "design_first")).toContain(
      'aria-hidden="true"',
    );
  });

  test("announces the chosen flow politely as one sentence", () => {
    expect(render("design_first")).toContain(
      '<p id="flow" role="status" class="sr-only">流れ: 準備、設計、人の承認、実装、検証、PR、人の確認、マージ後の CI</p>',
    );
  });

  test("leads every step but the first with an arrow so that no arrow ends a line", () => {
    const list = new RegExp(
      '<ol\\b[^>]*data-pattern="implementation"[^>]*>(.*?)</ol>',
    ).exec(render("implementation"))?.[1];

    expect((list ?? "").match(/<li\b[^>]*><svg\b/g)).toHaveLength(5);
  });
});
