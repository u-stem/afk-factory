import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsTableView } from "@/client/features/stats/components/stats-table-view";
import type { ShareBar } from "@/client/features/stats/lib/share-bar";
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
  test("gives the models a label column that fits a usual name at 390px", () => {
    expect(render({ ...TABLE, labelWidth: "model" })).toContain(
      '<col class="w-[9.5rem] @3xl:w-[10.5rem]"/>',
    );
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

function withBar(bar: ShareBar, unrecorded = false): StatsTable {
  return {
    ...TABLE,
    clipLabels: true,
    rows: [
      {
        id: "a",
        label: "Row A",
        unrecorded,
        bar,
        cells: [{ id: "count", text: "3" }],
      },
    ],
  };
}

describe("StatsTableView with share bars", () => {
  test("draws no track for a row without a bar", () => {
    expect(render()).not.toContain("aria-hidden");
  });

  test("draws the track under the name in the cell of the name", () => {
    expect(render(withBar({ percent: 30, hasTotal: true }))).toContain(
      '<span class="block truncate">Row A</span><span aria-hidden="true"',
    );
  });

  test("sets the length of the fill by the share of the row", () => {
    expect(render(withBar({ percent: 30, hasTotal: true }))).toContain(
      "width:30%",
    );
  });

  test("fills the row of a model with the accent colour", () => {
    expect(render(withBar({ percent: 30, hasTotal: true }))).toContain(
      "bg-primary",
    );
  });

  test("fills an unrecorded row with grey", () => {
    expect(render(withBar({ percent: 30, hasTotal: true }, true))).toContain(
      "bg-muted-foreground/80",
    );
  });

  test("keeps the height of a row without a total", () => {
    expect(render(withBar({ percent: 0, hasTotal: false }))).toContain(
      "invisible",
    );
  });

  test("aligns the numbers with the first line of the name in a row with a bar", () => {
    expect(render(withBar({ percent: 30, hasTotal: true }))).toContain(
      "align-top",
    );
  });

  test("leaves the alignment of a row without a bar as it is", () => {
    expect(render()).not.toContain("align-top");
  });
});
