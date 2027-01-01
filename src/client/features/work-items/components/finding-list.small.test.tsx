import { describe, expect, test } from "bun:test";

import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  type FindingItem,
  FindingList,
} from "@/client/features/work-items/components/finding-list";

const FIXED: FindingItem = {
  key: "a",
  title: "Reads the cache twice",
  label: "nits",
  depth: null,
  location: "src/server/cache.ts:12",
  status: "fixed",
  alerts: [],
  body: "Read it once",
};

const DECLINED: FindingItem = {
  ...FIXED,
  key: "b",
  title: "Rename the table",
  location: null,
  status: "declined",
};

function html(
  items: readonly FindingItem[],
  opened: readonly string[] = [],
  summed = true,
) {
  return renderToStaticMarkup(
    <FindingList
      items={items}
      whole="PR 全体"
      summed={summed}
      opened={new Set(opened)}
      onToggle={() => {}}
    />,
  );
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
}

// 一覧の要素の木から、行ごとの `onToggle` を集める。
function rowsOf(node: unknown): (() => void)[] {
  if (Array.isArray(node)) return node.flatMap(rowsOf);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { onToggle, children } = node.props;
  if (typeof onToggle === "function") return [() => void onToggle()];
  return rowsOf(children);
}

// 読み上げにだけ残した文字を除いた、目に見える文字。
function seenTextOf(markup: string): string {
  return textOf(markup.replaceAll(/<span class="sr-only">[^<]*<\/span>/g, ""));
}

describe("FindingList", () => {
  test("shows the weight and the place under the title", () => {
    expect(seenTextOf(html([FIXED]))).toMatch(
      /^Reads the cache twice.*NITS.*src\/server\/cache\.ts:12$/,
    );
  });

  test("drops the backticks around a name in the title", () => {
    expect(
      seenTextOf(html([{ ...FIXED, title: "Call `read` once" }])),
    ).toStartWith("Call read once");
  });

  test("names the place of a finding that no file holds", () => {
    expect(textOf(html([DECLINED]))).toContain("PR 全体");
  });

  test("hides the body of a closed row", () => {
    expect(textOf(html([FIXED]))).not.toContain("Read it once");
  });

  test("shows the body of an opened row", () => {
    expect(textOf(html([FIXED], ["a"]))).toContain("Read it once");
  });

  test("opens only the row of the key", () => {
    expect(
      html([FIXED, DECLINED], ["b"]).match(/aria-expanded="true"/g),
    ).toHaveLength(1);
  });

  test("has no button in a row that holds nothing to open", () => {
    expect(html([{ ...FIXED, body: null }])).not.toContain("<button");
  });

  test("keeps the alerts of a closed row visible", () => {
    expect(
      seenTextOf(html([{ ...FIXED, alerts: ["返信を止めました"] }])),
    ).toContain("返信を止めました");
  });

  test("keeps the status in words for a screen reader when the heading says it for all rows", () => {
    expect(textOf(html([DECLINED, { ...DECLINED, key: "c" }]))).toContain(
      "見送り",
    );
  });

  test("does not repeat the status in every row when the heading says it", () => {
    expect(
      seenTextOf(html([DECLINED, { ...DECLINED, key: "c" }])),
    ).not.toContain("見送り");
  });

  test("shows the status of every row that was not fixed when no heading says it", () => {
    expect(seenTextOf(html([DECLINED], [], false))).toContain("見送り");
  });

  test("shows the status in words in the rows that were not fixed when the rows differ", () => {
    expect(seenTextOf(html([FIXED, DECLINED]))).toMatch(
      /^(?!.*修正済み).*見送り/,
    );
  });

  test("shows a place that has no folder", () => {
    expect(seenTextOf(html([{ ...FIXED, location: "README.md:3" }]))).toMatch(
      /README\.md:3$/,
    );
  });

  test("reads the whole place as one text", () => {
    expect(html([FIXED])).toContain(">src/server/cache.ts:12</span>");
  });

  test("does not cut the place of a row that cannot be opened", () => {
    expect(html([{ ...FIXED, body: null }])).not.toContain("truncate");
  });

  test("tells the key of the row that was pressed", () => {
    const pressed: string[] = [];
    const list = FindingList({
      items: [FIXED, DECLINED],
      whole: "PR 全体",
      summed: true,
      opened: new Set(),
      onToggle: (key) => pressed.push(key),
    });
    for (const row of rowsOf(list)) row();

    expect(pressed).toEqual(["a", "b"]);
  });

  test("has no column of icons when no row has a status", () => {
    expect(
      html([
        { ...FIXED, status: null },
        { ...DECLINED, status: null },
      ]),
    ).not.toContain("rounded-full");
  });

  test("puts a ring in the place of the icon in a row whose status is not known", () => {
    expect(html([FIXED, { ...DECLINED, status: null }])).toContain(
      "rounded-full",
    );
  });

  test("says how far a must was checked", () => {
    expect(
      textOf(html([{ ...FIXED, label: "must", depth: "guessed" }])),
    ).toMatch(/MUST.*推測/);
  });
});
