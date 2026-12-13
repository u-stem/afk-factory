import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatTiles } from "@/client/features/stats/components/stat-tiles";
import type { StatTile } from "@/client/features/stats/lib/stats-view";

const WITH_DETAIL: StatTile = {
  id: "a",
  label: "止まった割合",
  value: [
    { text: "34", unit: false },
    { text: "%", unit: true },
  ],
  detail: "11 / 32",
};

const WITHOUT_DETAIL: StatTile = {
  id: "b",
  label: "確認待ちの時間の中央値",
  value: [{ text: "—", unit: false }],
  detail: undefined,
};

describe("StatTiles", () => {
  test("pairs each label with its value in a description list", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("<dt");
  });

  test("writes the amount and the unit of a value as separate parts", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("<span>34</span><span");
  });

  test("shows the line under the value", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("11 / 32");
  });

  test("keeps the height of the line under the value when there is none", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITHOUT_DETAIL]} />);
    expect(html).toContain("min-h-5");
  });

  test("lines up the rows of the tiles with a subgrid", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("grid-rows-subgrid");
  });
});
