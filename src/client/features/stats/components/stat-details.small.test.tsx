import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatDetails } from "@/client/features/stats/components/stat-details";
import type { DetailColumns } from "@/client/features/stats/lib/stats-view";

const COLUMNS: DetailColumns = [
  [
    {
      id: "pullRequests",
      title: "PR",
      rows: [
        { id: "count", label: "PR の件数", value: "12" },
        { id: "reason", label: "閉じた理由: 方針違い", value: "1" },
      ],
    },
  ],
  [
    {
      id: "afterMerge",
      title: "マージの後",
      rows: [{ id: "revert", label: "revert された割合", value: "0 / 3" }],
    },
    {
      id: "flow",
      title: "流れ",
      rows: [{ id: "retry", label: "やり直した回数", value: "0" }],
    },
  ],
];

function render(columns: DetailColumns = COLUMNS): string {
  return renderToStaticMarkup(<StatDetails columns={columns} />);
}

describe("StatDetails", () => {
  test("names each group with a section heading", () => {
    expect(render()).toContain(">流れ</h2>");
  });

  test("draws a rule under the heading of a group like the other sections", () => {
    expect(render()).toContain("border-t border-border");
  });

  test("puts the group heading before its rows", () => {
    expect(render()).toContain("</h2><div");
  });

  test("lets a group be read as a region named by its heading", () => {
    expect(render().match(/<section aria-labelledby=/g)?.length).toBe(3);
  });

  test("writes each row as a label and a value", () => {
    expect(render()).toContain(">PR の件数</dt>");
  });

  test("keeps the order of the columns and of the groups in a column", () => {
    const html = render();
    const positions = ["PR", "マージの後", "流れ"].map((title) =>
      html.indexOf(`>${title}</h2>`),
    );
    expect(
      positions.every(
        (position, index) => position > (positions[index - 1] ?? -1),
      ),
    ).toBe(true);
  });

  test("makes a column for each list of groups", () => {
    expect(render().match(/class="min-w-0"/g)?.length).toBe(2);
  });

  test("lays the columns side by side only when the page column is wide", () => {
    expect(render()).toContain("@3xl:grid-cols-2");
  });

  test("stacks the columns in one column by default", () => {
    // 幅の指定のない `grid-cols-2` が、クラスの並びのどこにも無いこと(先頭と末尾も含む)。
    expect(render()).not.toMatch(/class="(?:[^"]* )?grid-cols-2(?: [^"]*)?"/);
  });

  test("right-aligns the values with equal-width digits", () => {
    expect(render()).toContain("text-right tabular-nums");
  });

  test("writes a dash in the muted colour", () => {
    const html = render([
      [
        {
          id: "g",
          title: "流れ",
          rows: [{ id: "r", label: "名前", value: "—" }],
        },
      ],
    ]);
    expect(html).toContain("&#x27;] text-muted-foreground");
  });

  test("keeps the normal colour for a value", () => {
    expect(render()).not.toContain("&#x27;] text-muted-foreground");
  });

  test("leaves the bottom of the last row without padding", () => {
    expect(render()).toContain("last:pb-0");
  });

  test("writes every row at the same size and left edge", () => {
    expect(render()).not.toContain("pl-4");
  });
});
