import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatTiles } from "@/client/features/stats/components/stat-tiles";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import type { StatTile } from "@/client/features/stats/lib/stats-view";

const WITH_DETAIL: StatTile = {
  id: "stoppedRuns",
  label: "止まった割合",
  value: [
    { text: "34", kind: "amount" },
    { text: "%", kind: "unit" },
  ],
  detail: "11 / 32",
  sparkline: { form: "bars", heights: [50, 100] },
};

const WITHOUT_DETAIL: StatTile = {
  id: "medianMsInReview",
  label: "確認待ちの時間の中央値",
  value: [{ text: "—", kind: "none" }],
  detail: undefined,
  sparkline: undefined,
};

const WITH_LINE: StatTile = {
  id: "costUsdPerMerge",
  label: "マージ1件あたりの費用",
  value: [{ text: "$2.31", kind: "amount" }],
  detail: "マージ10件",
  sparkline: {
    form: "line",
    paths: ["M 25 50 L 75 0"],
    dots: [
      { x: 25, y: 50 },
      { x: 75, y: 0 },
      { x: 90, y: 100 },
    ],
  },
};

function render(
  tiles: readonly StatTile[],
  selected: TrendMetricId = "stoppedRuns",
): string {
  return renderToStaticMarkup(
    <StatTiles tiles={tiles} selected={selected} onSelect={() => undefined} />,
  );
}

describe("StatTiles", () => {
  test("is a group of radios with a name", () => {
    expect(render([WITH_DETAIL])).toContain(
      'role="radiogroup" aria-required="false" dir="ltr" data-slot="radio-group" aria-label="推移に出す数字"',
    );
  });

  test("makes each number a radio", () => {
    expect(
      render([WITH_DETAIL, WITHOUT_DETAIL]).match(/role="radio"/g),
    ).toHaveLength(2);
  });

  test("checks the selected number", () => {
    expect(render([WITH_DETAIL, WITHOUT_DETAIL])).toContain(
      'aria-checked="true" data-state="checked" value="stoppedRuns"',
    );
  });

  test("leaves the other numbers unchecked", () => {
    expect(render([WITH_DETAIL, WITHOUT_DETAIL])).toContain(
      'aria-checked="false" data-state="unchecked" value="medianMsInReview"',
    );
  });

  test("names a radio by its label, its value and its small line", () => {
    expect(render([WITH_DETAIL])).toContain(
      'aria-label="止まった割合 34% 11 / 32"',
    );
  });

  test("names a radio without a small line by its label and its value", () => {
    expect(render([WITHOUT_DETAIL])).toContain(
      'aria-label="確認待ちの時間の中央値 —"',
    );
  });

  test("lays one ground under the selected number only", () => {
    expect(
      render([WITH_DETAIL, WITHOUT_DETAIL]).match(
        /absolute inset-0 -z-10 bg-muted-foreground\/10/g,
      ),
    ).toHaveLength(1);
  });

  test("hides the ground from assistive technology", () => {
    expect(render([WITH_DETAIL])).toContain(
      '<span aria-hidden="true" class="pointer-events-none absolute inset-0 -z-10',
    );
  });

  test("lays no ground when no number of the group is selected", () => {
    expect(render([WITHOUT_DETAIL])).not.toContain("-z-10");
  });

  test("keeps the value copyable", () => {
    expect(render([WITH_DETAIL])).toContain("select-text");
  });

  test("writes the amount and the unit of a value as separate parts", () => {
    expect(render([WITH_DETAIL])).toContain("<span>34</span><span");
  });

  test("shows the line under the value", () => {
    expect(render([WITH_DETAIL])).toContain(">11 / 32</span>");
  });

  test("keeps the height of the line under the value when there is none", () => {
    expect(render([WITHOUT_DETAIL])).toContain("min-h-5");
  });

  test("keeps the line of a unit from growing the line of the value", () => {
    expect(render([WITH_DETAIL])).toContain(
      '<span class="mr-1.5 ml-0.5 text-[15px] leading-none',
    );
  });

  test("writes the dash of a number that cannot be given in a muted, light face", () => {
    expect(render([WITHOUT_DETAIL])).toContain(
      '<span class="font-normal text-muted-foreground">—</span>',
    );
  });

  test("rounds the frame like the cards of the list", () => {
    expect(render([WITH_DETAIL])).toContain("rounded-xl");
  });

  test("lines up the four rows of the numbers with a subgrid", () => {
    expect(render([WITH_DETAIL])).toContain(
      "row-span-4 grid grid-rows-subgrid",
    );
  });

  test("keeps the height of the small trend when there is none", () => {
    expect(render([WITHOUT_DETAIL])).toContain(
      '<span aria-hidden="true" class="relative mt-3 block h-6"></span>',
    );
  });

  test("draws the small trend of the selected number in the accent colour", () => {
    expect(render([WITH_DETAIL])).toContain("bg-primary");
  });

  test("draws the small trend of the other numbers in a muted colour", () => {
    expect(render([WITH_DETAIL], "medianMsInReview")).toContain(
      "bg-muted-foreground/40",
    );
  });

  test("draws a line for a number that is charted as a line", () => {
    expect(render([WITH_LINE], "stoppedRuns")).toContain('d="M 25 50 L 75 0"');
  });

  test("draws the line of the selected number in the accent colour", () => {
    expect(render([WITH_LINE], "costUsdPerMerge")).toContain(
      'class="stroke-primary"',
    );
  });

  test("puts a dot of 3px at every valued bucket as html so that it is not stretched", () => {
    expect(
      render([WITH_LINE]).match(
        /absolute size-\[3px\] -translate-1\/2 rounded-full/g,
      ),
    ).toHaveLength(3);
  });

  test("places a dot by its share of the width and the height", () => {
    expect(render([WITH_LINE])).toContain('style="left:90%;top:100%"');
  });

  test("draws the dots of the selected number in the accent colour", () => {
    expect(render([WITH_LINE], "costUsdPerMerge")).toContain(
      "rounded-full bg-primary",
    );
  });

  test("draws the dots of the other numbers in the colour of their line", () => {
    expect(render([WITH_LINE], "stoppedRuns")).toContain(
      "rounded-full bg-muted-foreground/50",
    );
  });

  test("keeps a bar of a small value at least two pixels high", () => {
    expect(render([WITH_DETAIL])).toContain("min-h-0.5");
  });

  test("keeps the thickness of the line when the box is stretched", () => {
    expect(render([WITH_LINE])).toContain('vector-effect="non-scaling-stroke"');
  });
});

describe("StatTiles of three numbers", () => {
  test("lets the third number span both columns on a narrow screen", () => {
    expect(render([WITH_DETAIL, WITHOUT_DETAIL, WITH_LINE])).toContain(
      "last:col-span-2 @2xl:last:col-span-1",
    );
  });

  test("puts them in one row on a wide screen", () => {
    expect(render([WITH_DETAIL, WITHOUT_DETAIL, WITH_LINE])).toContain(
      "@2xl:grid-cols-3",
    );
  });
});
