import { describe, expect, test } from "bun:test";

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

function html(items: readonly FindingItem[], opened: readonly string[] = []) {
  return renderToStaticMarkup(
    <FindingList
      items={items}
      whole="PR 全体"
      opened={new Set(opened)}
      onToggle={() => {}}
    />,
  );
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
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

  test("keeps the status in words for a screen reader when all rows have the same one", () => {
    expect(html([FIXED])).toMatch(
      /<span class="sr-only">(?:(?!<\/li>).)*修正済み/,
    );
  });

  test("shows the status in words in the rows that were not fixed when the rows differ", () => {
    expect(seenTextOf(html([FIXED, DECLINED]))).toMatch(
      /^(?!.*修正済み).*見送り/,
    );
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
