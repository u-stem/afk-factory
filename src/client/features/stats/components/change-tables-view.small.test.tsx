import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ChangeTables } from "@/client/features/stats/components/change-tables-view";
import {
  emptyMetrics,
  metrics,
  pullRequestGroup,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

function render(source: Metrics = metrics()): string {
  return renderToStaticMarkup(<ChangeTables metrics={source} />);
}

describe("ChangeTables", () => {
  test("makes a section for each table, named by its heading", () => {
    expect(render().match(/<section aria-labelledby=/g)?.length).toBe(5);
  });

  test("keeps the order of the sections", () => {
    const html = render();
    const positions = [
      "変更の大きさ（PR）",
      "変更の印（PR）",
      "危険度（PR）",
      "変更の大きさ（レビュー）",
      "PR 前のレビューの結果（PR）",
    ].map((title) => html.indexOf(`>${title}</h2>`));
    expect(
      positions.every(
        (position, index) => position > (positions[index - 1] ?? -1),
      ),
    ).toBe(true);
  });

  test("draws a rule under the heading like the other sections", () => {
    expect(render()).toContain("border-t border-border");
  });

  test("drops the margin above the first section", () => {
    expect(render()).toContain("[&amp;&gt;section:first-child]:mt-0");
  });

  test("makes a real table for each section", () => {
    expect(render().match(/<table /g)?.length).toBe(5);
  });

  test("names each table with a caption for the screen reader", () => {
    expect(render()).toContain(">変更の印（PR）</caption>");
  });

  test("gives the caption an id for the scroll box to be named by", () => {
    expect(render()).toMatch(/<caption id="[^"]+"/);
  });

  test("leaves the name of the scroll box to the overflow watcher", () => {
    expect(render()).toContain('<div class="scroll-shadow-x overflow-x-auto">');
  });

  test("keeps the padding under the header cells", () => {
    expect(render()).toContain("pt-3 pb-2");
  });

  test("gives every column header a scope", () => {
    expect(render().match(/<th scope="col"/g)?.length).toBe(5 + 5 + 5 + 5 + 5);
  });

  test("gives every row a header with a scope", () => {
    expect(render().match(/<th scope="row"/g)?.length).toBe(5 + 3 + 4 + 5 + 3);
  });

  test("hides the name of the label column from the eye", () => {
    expect(render()).toContain('<span class="sr-only">印</span>');
  });

  test("right-aligns the numbers with equal-width digits", () => {
    expect(render()).toContain("tabular-nums");
  });

  test("keeps the label column at the left edge while the table scrolls", () => {
    expect(render()).toContain("sticky left-0");
  });

  test("never breaks a number", () => {
    expect(render()).toContain("text-right whitespace-nowrap");
  });

  test("writes a dash in the muted colour", () => {
    expect(render(emptyMetrics())).toContain(
      '&#x27;] text-muted-foreground">—</td>',
    );
  });

  test("keeps the normal colour for a number of a recorded row", () => {
    const source = metrics({
      byChange: {
        ...metrics().byChange,
        pullRequests: {
          ...metrics().byChange.pullRequests,
          bySize: {
            ...metrics().byChange.pullRequests.bySize,
            under_50: pullRequestGroup({ pullRequestCount: 7 }),
          },
        },
      },
    });
    expect(render(source)).toContain('&#x27;]">7</td>');
  });

  test("fades the numbers that slide under the label column", () => {
    expect(render()).toContain("after:bg-linear-to-r");
  });

  test("gives the label column a width that fits its names", () => {
    expect(render()).toContain('<col class="w-28 @3xl:w-[10.5rem]"/>');
  });

  test("gives each column the width the table model names", () => {
    expect(render()).toContain('<col style="width:10rem"/>');
  });

  test("writes the number of an unrecorded row in the muted colour", () => {
    expect(render()).toContain('&#x27;] text-muted-foreground">0</td>');
  });

  test("explains the unrecorded rows once", () => {
    expect(
      render().match(/「記録なし」には、記録を始める前の変更などが入ります。/g)
        ?.length,
    ).toBe(1);
  });

  test("puts the explanation under the last table that has an unrecorded row", () => {
    const html = render();
    const note = html.indexOf("「記録なし」には");

    expect([
      html.indexOf(">変更の大きさ（レビュー）</h2>") < note,
      note < html.indexOf(">PR 前のレビューの結果（PR）</h2>"),
    ]).toEqual([true, true]);
  });

  test("puts the explanation right after the table, with nothing between", () => {
    expect(render()).toMatch(
      /<\/table><\/div><\/div><\/section><p class="mt-4 text-\[13px\] text-muted-foreground">「記録なし」には/,
    );
  });

  test("leaves the bottom of the last row without padding", () => {
    expect(render()).toContain("[&amp;_tbody_tr:last-child&gt;*]:pb-0");
  });
});
