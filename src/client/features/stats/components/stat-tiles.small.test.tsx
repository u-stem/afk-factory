import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatTiles } from "@/client/features/stats/components/stat-tiles";
import type { StatTile } from "@/client/features/stats/lib/stats-view";

const WITH_DETAIL: StatTile = {
  id: "a",
  label: "止まった割合",
  value: [
    { text: "34", kind: "amount" },
    { text: "%", kind: "unit" },
  ],
  detail: "11 / 32",
  stackedDetail: false,
};

const WITHOUT_DETAIL: StatTile = {
  id: "b",
  label: "確認待ちの時間の中央値",
  value: [{ text: "—", kind: "none" }],
  detail: undefined,
  stackedDetail: false,
};

const STACKED: StatTile = { ...WITH_DETAIL, stackedDetail: true };

describe("StatTiles", () => {
  test("keeps the height of two lines under the value when the line is stacked", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[STACKED]} />);
    expect(html).toContain("min-h-10");
  });

  test("breaks the line under the value where the text says so when it is stacked", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[STACKED]} />);
    expect(html).toContain("whitespace-pre-line");
  });

  test("keeps the height of one line when the line is not stacked", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).not.toContain("min-h-10");
  });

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

  test("writes the dash of a number that cannot be given in a muted, light face", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITHOUT_DETAIL]} />);
    expect(html).toContain(
      '<span class="font-normal text-muted-foreground">—</span>',
    );
  });

  test("hides the empty line under the value from assistive technology", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITHOUT_DETAIL]} />);
    expect(html).toContain('<dd aria-hidden="true"');
  });

  test("does not hide the line under the value when there is one", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).not.toContain('aria-hidden="true"');
  });

  test("rounds the frame like the cards of the list", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("rounded-xl");
  });

  test("lines up the rows of the tiles with a subgrid", () => {
    const html = renderToStaticMarkup(<StatTiles tiles={[WITH_DETAIL]} />);
    expect(html).toContain("grid-rows-subgrid");
  });
});
