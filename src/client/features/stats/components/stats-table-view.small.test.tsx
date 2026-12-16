import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsTableView } from "@/client/features/stats/components/stats-table-view";
import type { StatsTable } from "@/client/features/stats/lib/stats-table";

const TABLE: StatsTable = {
  id: "sample",
  title: "Sample",
  rowHeader: "Name",
  labelWidth: "short",
  columns: [{ id: "count", label: "Count", width: 4 }],
  rows: [
    {
      id: "a",
      label: "Row A",
      unrecorded: false,
      cells: [{ id: "count", text: "3" }],
    },
  ],
};

function render(table: StatsTable = TABLE): string {
  return renderToStaticMarkup(<StatsTableView table={table} />);
}

describe("StatsTableView", () => {
  test("leaves the label column without a width when it takes the rest", () => {
    expect(render({ ...TABLE, labelWidth: "rest" })).toContain(
      "<colgroup><col/><col style=",
    );
  });

  test("keeps the table at least as wide as the label minimum and the columns", () => {
    expect(render({ ...TABLE, labelWidth: "rest" })).toContain(
      'style="min-width:13.5rem"',
    );
  });

  test("leaves a table with a fixed label column without a minimum width", () => {
    expect(render()).not.toContain("min-width");
  });

  test("gives a fixed label column its width", () => {
    expect(render()).toContain('<col class="w-28 @3xl:w-[10.5rem]"/>');
  });

  test("writes the name of a row as it is by default", () => {
    expect(render()).toContain(">Row A</th>");
  });

  test("keeps the name of a row out of a box that clips it by default", () => {
    expect(render()).not.toContain("truncate");
  });

  test("clips the name of a row in a box of its own when the table asks", () => {
    expect(render({ ...TABLE, clipLabels: true })).toContain(
      '<span class="block truncate">Row A</span>',
    );
  });

  test("does not clip the cell of the label itself, which holds the fade", () => {
    expect(render({ ...TABLE, clipLabels: true })).not.toMatch(
      /<th scope="row" class="[^"]*truncate/,
    );
  });
});
