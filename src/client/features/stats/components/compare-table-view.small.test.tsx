import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { CompareTableView } from "@/client/features/stats/components/compare-table-view";
import {
  type CompareCell,
  type CompareTable,
  countCell,
  ratioCell,
} from "@/client/features/stats/lib/compare-table";

function tableOf(cell: CompareCell): CompareTable {
  return {
    title: "見比べる表",
    rowHeader: "大きさ",
    columns: [{ id: cell.id, label: "後からの不具合" }],
    rows: [{ id: "large", label: "500行以上", cells: [cell] }],
  };
}

const RATIO = ratioCell("defects", { numerator: 18, denominator: 109 });

function render(cell: CompareCell = RATIO, dense?: boolean): string {
  return renderToStaticMarkup(
    <CompareTableView
      table={tableOf(cell)}
      {...(dense === undefined ? {} : { dense })}
    />,
  );
}

describe("CompareTableView", () => {
  test("names the table with a caption for the screen reader", () => {
    expect(render()).toMatch(/<caption id="[^"]+" class="sr-only">見比べる表</);
  });

  test("gives the rows and the columns a header", () => {
    expect([
      render().match(/<th scope="col"/g)?.length,
      render().match(/<th scope="row"/g)?.length,
    ]).toEqual([2, 1]);
  });

  test("leaves the name of the scroll box to the overflow watcher", () => {
    expect(render()).toContain('<div class="scroll-shadow-x overflow-x-auto">');
  });

  test("writes the ratio, the counts behind it and the bar", () => {
    expect(render()).toMatch(/17%<\/span>.*18 \/ 109<\/span>.*width:16\.5/);
  });

  test("writes a number alone, without a track", () => {
    expect(render(countCell("merged", 109))).not.toContain("aria-hidden");
  });

  test("subdues a dash", () => {
    expect(
      render(ratioCell("defects", { numerator: 0, denominator: 0 })),
    ).toContain('<span class="text-muted-foreground">—</span>');
  });

  test("hides the counts only in a narrow dense table", () => {
    expect(
      [render(), render(RATIO, true)].map((html) =>
        html.includes("hidden @xl:inline"),
      ),
    ).toEqual([false, true]);
  });
});
