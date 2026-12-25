import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ModelCalls } from "@/client/features/stats/components/model-calls-view";
import {
  emptyMetrics,
  metrics,
  modelCallMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

function render(calls: Metrics["modelCalls"] = metrics().modelCalls): string {
  return renderToStaticMarkup(<ModelCalls calls={calls} />);
}

// 日本語の文は、改行の位置の目印(`Phrases`)で区切られるので、タグを除いた文字で比べる。
function textOf(html: string): string {
  return html.replaceAll(/<[^>]*>/g, "");
}

describe("ModelCalls with records", () => {
  test("makes one section named by the heading", () => {
    expect(render()).toContain(">モデルごとの呼び出し</h2>");
  });

  test("makes a single section", () => {
    expect(render().match(/<section /g)?.length).toBe(1);
  });

  test("draws a rule under the heading like the other sections", () => {
    expect(render()).toContain("border-t border-border");
  });

  test("drops the margin above the first section", () => {
    expect(render()).toContain("[&amp;&gt;section:first-child]:mt-0");
  });

  test("names the table with a caption for the screen reader", () => {
    expect(render()).toContain(">モデルごとの呼び出し</caption>");
  });

  test("makes a row for each pair of a model and an effort", () => {
    expect(render().match(/<th scope="row"/g)?.length).toBe(6);
  });

  test("names the columns", () => {
    expect(render().match(/<th scope="col"[^>]*>([^<]+)<\/th>/g)).toEqual([
      expect.stringContaining(">effort<"),
      expect.stringContaining(">呼び出し<"),
      expect.stringContaining(">失敗<"),
      expect.stringContaining(">費用<"),
    ]);
  });

  test("writes a model name as text, not as a link", () => {
    expect(render()).not.toContain("<a ");
  });

  test("clips a long name inside the cell without wrapping", () => {
    expect(render()).toContain('<span class="block truncate">claude-opus-4-8');
  });

  test("never wraps the name", () => {
    expect(render()).toContain("whitespace-nowrap text-muted-foreground");
  });

  test("writes the cost of a model", () => {
    expect(render()).toContain(">$12.50</td>");
  });

  test("writes a dash in the muted colour for a cost that was not given", () => {
    expect(render()).toContain(
      '&#x27;] text-muted-foreground align-top">—</td>',
    );
  });

  test("puts the count of the launches under the table with nothing between", () => {
    expect(render()).toMatch(
      /<\/table><\/div><\/div><\/section><p class="mt-4 text-\[13px\] text-muted-foreground">記録が届いた起動 34 \/ 39<\/p>/,
    );
  });

  test("escapes a model name and an effort that look like markup", () => {
    const calls = modelCallMetrics({
      launches: 1,
      launchesWithRecords: 1,
      byEffort: {
        rows: [
          {
            model: "<b>x</b>",
            effort: "<i>y</i>",
            requests: 1,
            failures: 0,
            costUsd: null,
          },
        ],
        others: null,
      },
    });

    expect(render(calls)).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(render(calls)).toContain("&lt;i&gt;y&lt;/i&gt;");
  });

  test("writes the pairs beyond the cap as the last row, in the muted colour", () => {
    const calls = modelCallMetrics({
      launches: 2,
      launchesWithRecords: 2,
      byEffort: {
        rows: [
          { model: "a", effort: null, requests: 1, failures: 0, costUsd: 1 },
        ],
        others: { groups: 12, requests: 40, failures: 2, costUsd: 0.5 },
      },
    });

    expect(render(calls)).toMatch(
      /<th scope="row"[^>]*><span class="block truncate">そのほか12件<\/span><span aria-hidden="true"[^>]*>.*?<\/span><\/span><\/th><td [^>]*text-muted-foreground align-top">—<\/td>/,
    );
  });

  test("draws a bar under the name of each row", () => {
    expect(render().match(/aria-hidden="true"/g)?.length).toBe(6);
  });

  test("draws the bar of the pairs beyond the cap in grey", () => {
    const calls = modelCallMetrics({
      launches: 2,
      launchesWithRecords: 2,
      byEffort: {
        rows: [
          { model: "a", effort: null, requests: 1, failures: 0, costUsd: 1 },
        ],
        others: { groups: 12, requests: 40, failures: 2, costUsd: 0.5 },
      },
    });

    expect(render(calls).match(/bg-muted-foreground\/80 /g)?.length).toBe(1);
  });

  test("does not write a percentage for the bars", () => {
    expect(textOf(render())).not.toContain("%");
  });

  test("does not write the totals of the table", () => {
    expect(render()).not.toContain("合計");
  });
});

describe("ModelCalls without a row", () => {
  const NO_LAUNCHES = emptyMetrics().modelCalls;

  test("keeps the section", () => {
    expect(render(NO_LAUNCHES)).toContain(">モデルごとの呼び出し</h2>");
  });

  test("says there were no launches instead of a table", () => {
    expect(textOf(render(NO_LAUNCHES))).toContain(
      "この期間に、起動はありません。",
    );
  });

  test("makes no table", () => {
    expect(render(NO_LAUNCHES)).not.toContain("<table");
  });

  test("says no records arrived for the launches", () => {
    const calls = modelCallMetrics({ launches: 4, launchesWithRecords: 0 });

    expect(textOf(render(calls))).toContain(
      "この期間の起動4件に、記録は届いていません。",
    );
  });

  test("writes the count of the launches only under a table", () => {
    expect(render(NO_LAUNCHES)).not.toContain("記録が届いた起動");
  });

  test("keeps the empty sentence in the middle of the section", () => {
    expect(render(NO_LAUNCHES)).toContain("text-center");
  });
});
