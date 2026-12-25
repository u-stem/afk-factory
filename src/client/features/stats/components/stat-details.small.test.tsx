import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  ACCENT_FILL,
  REST_FILL,
} from "@/client/features/stats/components/chart-fills";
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
      rows: [{ id: "ciFailed", label: "CI が失敗した割合", value: "0 / 3" }],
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

const BAR_COLUMNS: DetailColumns = [
  [
    {
      id: "findings",
      title: "指摘",
      rows: [
        {
          id: "total",
          label: "指摘の件数",
          value: "10",
        },
        {
          id: "must",
          label: "MUST の指摘",
          value: "4",
          bar: { percent: 40 },
        },
        {
          id: "imo",
          label: "IMO の指摘",
          value: "0",
          bar: { percent: 0 },
        },
      ],
    },
  ],
];

describe("StatDetails with share bars", () => {
  test("draws a track for each row that has a bar", () => {
    expect(render(BAR_COLUMNS).match(/aria-hidden="true"/g)?.length).toBe(2);
  });

  test("draws no track for a row without a bar", () => {
    expect(render()).not.toContain("aria-hidden");
  });

  test("sets the length of the fill by the share of the row", () => {
    expect(render(BAR_COLUMNS)).toContain("width:40%");
  });

  test("fills the bar with the accent colour", () => {
    expect(render(BAR_COLUMNS)).toContain(ACCENT_FILL);
  });

  test("fills the bar of a subdued row with gray", () => {
    const html = render([
      [
        {
          id: "errors",
          title: "内部エラー",
          rows: [
            {
              id: "others",
              label: "そのほか",
              value: "2件",
              bar: { percent: 20 },
              subdued: true,
            },
          ],
        },
      ],
    ]);

    expect([html.includes(REST_FILL), html.includes(ACCENT_FILL)]).toEqual([
      true,
      false,
    ]);
  });

  test("puts the track in the name of the row, which a definition list can hold", () => {
    expect(render(BAR_COLUMNS)).toMatch(
      /<dt[^>]*>MUST の指摘<span aria-hidden="true"/,
    );
  });

  test("keeps the text of a row with a bar the same as a row without one", () => {
    expect(render(BAR_COLUMNS)).toContain(">4</dd>");
  });

  test("places the track against the row, under the text", () => {
    expect(render(BAR_COLUMNS)).toContain("absolute inset-x-0 bottom-2");
  });

  test("makes room for the track below the text of the row", () => {
    expect(render(BAR_COLUMNS)).toContain("pb-5");
  });

  test("leaves a row without a bar at the height of a plain row", () => {
    expect(render()).not.toContain("pb-5");
  });
});

describe("StatDetails of a group without rows", () => {
  test("shows the text instead of the rows", () => {
    const html = render([
      [{ id: "none", title: "内訳", rows: [], emptyText: "ありません。" }],
    ]);

    expect([html.includes("ありません。"), html.includes("<dl")]).toEqual([
      true,
      false,
    ]);
  });
});
