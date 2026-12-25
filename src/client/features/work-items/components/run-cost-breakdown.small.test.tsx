import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RunCostBreakdown } from "@/client/features/work-items/components/run-cost-breakdown";

const HTML = renderToStaticMarkup(
  <RunCostBreakdown
    itemKind="feature"
    breakdown={{
      steps: [
        {
          label: "implementing",
          costUsd: 2.6,
          parts: [
            { model: "claude-opus-5-6", effort: "medium", costUsd: 2.3 },
            { model: "claude-haiku-5-5", effort: null, costUsd: 0.3 },
          ],
        },
        { label: "claim_checking", costUsd: null, parts: [] },
      ],
      unrecordedUsd: 0.2,
    }}
  />,
);

// 行ごとの、セルの文字。広い幅の列(狭い幅では隠す)だけを読む。
function cellsOf(html: string): string[][] {
  return html
    .split("<tr")
    .slice(1)
    .map((row) =>
      row
        .replace(/<span class="block[^>]*>[^<]*<\/span>/g, "")
        .split(/<t[hd]/)
        .slice(1)
        .map((cell) => `<${cell}`.replace(/<[^>]*>/g, "")),
    );
}

describe("RunCostBreakdown", () => {
  test("names the table with its caption", () => {
    expect(HTML).toMatch(/<caption[^>]*>費用の内訳<\/caption>/);
  });

  test("writes the steps, the pairs of a mixed step and what is not recorded", () => {
    expect(cellsOf(HTML)).toEqual([
      ["工程", "モデルと effort", "費用"],
      ["実装", "", "$2.60"],
      ["実装", "claude-opus-5-6 · effort medium", "$2.30"],
      ["実装", "claude-haiku-5-5 · effort 記録なし", "$0.30"],
      ["本文の確かめ", "", "記録なし"],
      ["内訳の記録なし", "", "$0.20"],
    ]);
  });

  test("shows the name of a mixed step once and keeps it for the reading of its pairs", () => {
    expect([
      HTML.split('<span class="sr-only">実装</span>').length - 1,
      HTML.split('<span class="">実装</span>').length - 1,
    ]).toEqual([2, 1]);
  });

  test("puts the model and the effort under the step only while their column is hidden", () => {
    expect([
      HTML.match(/<span class="block[^"]*@md:hidden">/g)?.length,
      HTML.match(/<td class="[^"]*@max-md:hidden">/g)?.length,
    ]).toEqual([2, 5]);
  });

  test("writes a cost without a record in the muted color", () => {
    expect(HTML).toMatch(/<td class="[^"]*text-muted-foreground">記録なし</);
  });

  test("scopes every heading to its column or its row", () => {
    expect([
      HTML.match(/<th scope="col"/g)?.length,
      HTML.match(/<th scope="row"/g)?.length,
      HTML.match(/<th/g)?.length,
    ]).toEqual([3, 5, 9]); // `<thead` も `<th` で始まる。
  });
});
