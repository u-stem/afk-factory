import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { NOW, product, summary, TIME_ZONE } from "@/cli/fakes.test-support";
import { createStyle } from "@/cli/lib/style";
import {
  doneEmptyText,
  renderFinished,
  renderUnfinished,
  unfinishedEmptyText,
} from "@/cli/render/list";
import {
  doneEmptyText as clientDoneEmptyText,
  unfinishedEmptyText as clientUnfinishedEmptyText,
} from "@/client/features/work-items/lib/work-item-views";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

const STORE = product({ id: "p-store", name: "ストア" });

describe("renderUnfinished", () => {
  test("groups the items by status in the order of the screen", () => {
    const list = {
      items: [
        summary({ number: 3, title: "待つ項目", status: "todo" }),
        summary({
          number: 1,
          title: "壊れた項目",
          status: "failed",
          run: {
            phase: "verifying",
            fixCount: 0,
            result: "failed",
            failureKind: "checks_failed",
            startedAt: "2026-12-04T00:10:00.000Z",
            prNumber: null,
            prUrl: null,
            pauseReason: null,
            resumeRequested: false,
            activeMs: 0,
            pausedMs: 0,
            resumesAt: null,
          },
        }),
        summary({
          number: 12,
          title: "保留の項目",
          status: "on_hold",
          kind: "bug",
        }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(renderUnfinished(list, [], PLAIN, undefined)).toEqual([
      "失敗 (1)",
      "   #1  機能    壊れた項目  12月4日",
      "               検証が通りませんでした",
      "",
      "待機中 (1)  上から順に着手します",
      "   #3  機能    待つ項目    12月4日",
      "",
      "保留 (1)  着手されません",
      "  #12  不具合  保留の項目  12月4日",
    ]);
  });

  test("adds the product column only when an item has a product", () => {
    const list = {
      items: [
        summary({ number: 1, title: "a", productId: "p-store" }),
        summary({ number: 2, title: "b" }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(renderUnfinished(list, [STORE], PLAIN, undefined)).toEqual([
      "待機中 (2)  上から順に着手します",
      "  #1  機能  a  ストア  12月4日",
      "  #2  機能  b          12月4日",
    ]);
  });

  test("narrows the items to the product", () => {
    const list = {
      items: [
        summary({ number: 1, title: "a", productId: "p-store" }),
        summary({ number: 2, title: "b" }),
      ],
      doneCount: 5,
      doneCountByProduct: { "p-store": 2 },
    };

    expect(renderUnfinished(list, [STORE], PLAIN, STORE)).toEqual([
      "待機中 (1)  上から順に着手します",
      "  #1  機能  a  ストア  12月4日",
      "",
      "終わった項目 2 件（afkctl list --done）",
    ]);
  });

  test("points to the finished items", () => {
    const list = {
      items: [summary({ number: 1, title: "a" })],
      doneCount: 7,
      doneCountByProduct: {},
    };

    expect(renderUnfinished(list, [], PLAIN, undefined).at(-1)).toBe(
      "終わった項目 7 件（afkctl list --done）",
    );
  });

  test("cuts the titles to the width of the terminal", () => {
    const list = {
      items: [
        summary({
          number: 1,
          title: "とても長いタイトルをここに書いて端末の幅を超える",
        }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    const lines = renderUnfinished(
      list,
      [],
      { ...PLAIN, width: 40 },
      undefined,
    );

    expect(lines[1]).toBe("  #1  機能  とても長いタイトル…  12月4日");
  });

  test("tells that there are no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(renderUnfinished(empty, [], PLAIN, undefined)).toEqual([
      "作業項目はまだありません。",
    ]);
  });

  test("tells that only the finished items remain", () => {
    const empty = { items: [], doneCount: 4, doneCountByProduct: {} };

    expect(renderUnfinished(empty, [], PLAIN, undefined)).toEqual([
      "未完了の作業項目はありません。",
    ]);
  });

  test("tells that a product has no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(renderUnfinished(empty, [STORE], PLAIN, STORE)).toEqual([
      "このプロダクトの作業項目はまだありません。",
    ]);
  });

  test("colors the failed heading in red and dims the secondary text", () => {
    const style = createStyle(true);
    const list = {
      items: [summary({ number: 1, title: "a", status: "failed" })],
      doneCount: 0,
      doneCountByProduct: {},
    };

    const lines = renderUnfinished(list, [], { ...PLAIN, style }, undefined);

    expect(lines.slice(0, 2)).toEqual([
      "\u001b[31m失敗 (1)\u001b[39m",
      "  \u001b[2m#1\u001b[22m  機能  a  \u001b[2m12月4日\u001b[22m",
    ]);
  });
});

describe("renderFinished", () => {
  test("lists the finished items with their result and finish date", () => {
    const page = {
      items: [
        summary({
          number: 5,
          title: "終わった",
          status: "done",
          finishedAt: "2026-12-05T01:00:00.000Z",
        }),
        summary({
          number: 4,
          title: "やめた",
          status: "canceled",
          finishedAt: null,
        }),
      ],
      hasMore: false,
    };

    expect(renderFinished(page, [], PLAIN, false)).toEqual([
      "#5  完了  終わった  12月5日",
      "#4  中止  やめた",
    ]);
  });

  test("says that older items exist", () => {
    const page = {
      items: [summary({ number: 5, status: "done" })],
      hasMore: true,
    };

    expect(renderFinished(page, [], PLAIN, false).at(-1)).toBe(
      "さらに古い項目があります。--limit で件数を増やせます。",
    );
  });

  test("tells that nothing is finished", () => {
    expect(
      renderFinished({ items: [], hasMore: false }, [], PLAIN, true),
    ).toEqual(["このプロダクトの完了した作業項目はまだありません。"]);
  });
});

// 空の表示は、画面と同じ文を使う。
describe("the empty texts", () => {
  test.each([
    [false, 0],
    [false, 3],
    [true, 0],
    [true, 3],
  ])(
    "tell the unfinished view as the screen does (%p, %d)",
    (inProduct, done) => {
      expect(unfinishedEmptyText(inProduct, done)).toBe(
        clientUnfinishedEmptyText(inProduct, done),
      );
    },
  );

  test.each([[false], [true]])(
    "tell the done view as the screen does (%p)",
    (inProduct) => {
      expect(doneEmptyText(inProduct)).toBe(clientDoneEmptyText(inProduct));
    },
  );
});
