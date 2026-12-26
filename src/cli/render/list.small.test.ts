import { describe, expect, test } from "bun:test";

import type { FinishedList, Product, WorkItemList } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { NOW, product, summary, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import {
  finishedNotice,
  renderFinished,
  renderUnfinished,
  unfinishedNotice,
} from "@/cli/render/list";
import type { WorkItemStatus } from "@/shared/api-types";
import type { SectionFactory } from "@/shared/work-item-sections";

const UPDATE_PENDING =
  "新しい版（v0.69.0）を入れるため、動いている作業が終わるまで着手を控えています";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

// 端末に出すときの装飾。色は切って、印だけを付ける。
const MARKED: RenderEnv = { ...PLAIN, style: createStyle(false, true) };

const STORE = product({ id: "p-store", name: "ストア" });

// サーバーの値は、洗ってから渡す(`toSafe`)。
function unfinished(
  list: WorkItemList,
  products: readonly Product[],
  env: RenderEnv,
  filter: {
    product?: Product;
    status?: WorkItemStatus;
    factory?: SectionFactory;
  } = {},
) {
  return renderUnfinished(toSafe(list), toSafe(products), env, {
    product: filter.product === undefined ? undefined : toSafe(filter.product),
    status: filter.status,
    factory: filter.factory,
  });
}

function finished(
  page: FinishedList,
  products: readonly Product[],
  env: RenderEnv,
  filter: { inProduct?: boolean; status?: WorkItemStatus } = {},
) {
  return renderFinished(toSafe(page), toSafe(products), env, {
    inProduct: filter.inProduct ?? false,
    status: filter.status,
  });
}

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
            limitStop: null,
            startedAt: "2026-12-04T00:10:00.000Z",
            prNumber: null,
            prUrl: null,
            pauseReason: null,
            resumeRequested: false,
            activeMs: 0,
            pausedMs: 0,
            resumesAt: null,
            stopResume: "none",
            originRunId: null,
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

    expect(unfinished(list, [], PLAIN)).toEqual([
      "失敗 1",
      "   AFK-1  機能    壊れた項目  12月4日",
      "                  検証が通りませんでした",
      "",
      "着手待ち 1  上から順に着手します",
      "   AFK-3  機能    待つ項目    12月4日",
      "",
      "保留 1  着手されません",
      "  AFK-12  不具合  保留の項目  12月4日",
    ]);
  });

  test("puts the items that wait for their start time below the queued ones, the earliest first", () => {
    const list = {
      items: [
        summary({
          number: 4,
          title: "後の項目",
          startAfter: "2026-12-24T08:00:00.000Z",
          startBlocker: "scheduled",
        }),
        summary({ number: 3, title: "待つ項目" }),
        summary({
          number: 5,
          title: "先の項目",
          startAfter: "2026-12-23T00:00:00.000Z",
          startBlocker: "scheduled",
        }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(unfinished(list, [], PLAIN)).toEqual([
      "着手待ち 1  上から順に着手します",
      "  AFK-3  機能  待つ項目  12月4日",
      "",
      "予約 2",
      "  AFK-5  機能  先の項目  12月4日",
      "               12月23日 9:00 から",
      "  AFK-4  機能  後の項目  12月4日",
      "               12月24日 17:00 から",
    ]);
  });

  test("puts the items that wait for other work or the CI in one section below the running ones", () => {
    const list = {
      items: [
        summary({ number: 4, title: "待つ項目" }),
        summary({ number: 3, title: "マージした", status: "merge_checking" }),
        summary({
          number: 2,
          title: "レビュー",
          status: "reported",
          kind: "review",
          findingFixWait: "fix_running",
        }),
        summary({
          number: 1,
          title: "PR",
          status: "in_review",
          factoryWait: { reason: "reviewing", reviewNumber: 5 },
        }),
        summary({ number: 6, title: "動く項目", status: "running" }),
        summary({
          number: 7,
          title: "CI を待つレビュー",
          kind: "review",
          startBlocker: "ci_running",
        }),
        summary({
          number: 8,
          title: "CI が失敗した",
          status: "merge_checking",
          postMergeProblem: "ci_failed",
        }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], MARKED).filter((line) => /^[!✗›-] /.test(line)),
    ).toEqual([
      "! マージ後の CI 待ち 1",
      "› 進行中 1",
      "› 結果待ち 4",
      "- 着手待ち 1  上から順に着手します",
    ]);
  });

  test("keeps a queued item that waits for the CI in the queue while auto-run is off", () => {
    const list = {
      items: [
        summary({
          number: 7,
          title: "CI を待つレビュー",
          kind: "review",
          startBlocker: "ci_running",
        }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: false, updatePending: null },
      })[0],
    ).toBe("着手待ち 1  自動進行が切れているため着手されません");
  });

  test("puts the section of the items that wait for input first, above the failed ones", () => {
    const list = {
      items: [
        summary({ number: 1, title: "壊れた項目", status: "failed" }),
        summary({ number: 2, title: "問う項目", status: "awaiting_input" }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], PLAIN).filter((line) => line.endsWith(" 1")),
    ).toEqual(["入力待ち 1", "失敗 1"]);
  });

  test("marks the heading of the items that wait for input as a thing to do, not as an error", () => {
    const list = {
      items: [
        summary({ number: 2, title: "問う項目", status: "awaiting_input" }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(unfinished(list, [], colored)[0]).toBe(
      "\u001b[33m!\u001b[39m \u001b[1m入力待ち\u001b[22m \u001b[2m1\u001b[22m",
    );
  });

  test.each([
    ["awaiting_input", "!"],
    ["failed", "✗"],
    ["in_review", "!"],
    ["reported", "!"],
    ["paused", "-"],
    ["running", "›"],
    ["merge_checking", "›"],
    ["todo", "-"],
    ["on_hold", "-"],
  ] as const)("marks the heading of %s with %s", (status, mark) => {
    const list = {
      items: [summary({ number: 1, title: "a", status })],
      doneCount: 0,
      doneCountByProduct: {},
    };

    const [heading] = unfinished(list, [], MARKED);

    expect(heading?.slice(0, 1)).toBe(mark);
  });

  test("puts the mark and the count in the heading on a terminal", () => {
    const list = {
      items: [
        summary({ number: 1, title: "a", status: "in_review" }),
        summary({ number: 2, title: "b", status: "in_review" }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(unfinished(list, [], MARKED)[0]).toBe("! 確認待ち 2");
  });

  test("says nothing starts in the waiting section while auto-run is off", () => {
    const list = {
      items: [summary({ number: 1, title: "a" })],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: false, updatePending: null },
      }),
    ).toEqual([
      "着手待ち 1  自動進行が切れているため着手されません",
      "  AFK-1  機能  a  12月4日",
    ]);
  });

  test("keeps the usual waiting note while auto-run is on", () => {
    const list = {
      items: [summary({ number: 1, title: "a" })],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: true, updatePending: null },
      })[0],
    ).toBe("着手待ち 1  上から順に着手します");
  });

  test("says the waiting items wait for an automatic update", () => {
    const list = {
      items: [summary({ number: 1, title: "a" })],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: true, updatePending: UPDATE_PENDING },
      })[0],
    ).toBe(`着手待ち 1  ${UPDATE_PENDING}`);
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

    expect(unfinished(list, [STORE], PLAIN)).toEqual([
      "着手待ち 2  上から順に着手します",
      "  AFK-1  機能  a  ストア  12月4日",
      "  AFK-2  機能  b          12月4日",
    ]);
  });

  test("leaves the product column empty for a product that is not listed", () => {
    const list = {
      items: [
        summary({ number: 1, title: "a", productId: "p-store" }),
        summary({ number: 2, title: "b", productId: "gone" }),
      ],
      doneCount: 0,
      doneCountByProduct: {},
    };

    expect(unfinished(list, [STORE], PLAIN)).toEqual([
      "着手待ち 2  上から順に着手します",
      "  AFK-1  機能  a  ストア  12月4日",
      "  AFK-2  機能  b          12月4日",
    ]);
  });

  test("counts the finished items of the product it was narrowed to", () => {
    const list = {
      items: [summary({ number: 1, title: "a", productId: "p-store" })],
      doneCount: 5,
      doneCountByProduct: { "p-store": 2 },
    };

    expect(unfinishedNotice(toSafe(list), toSafe(STORE))).toBe(
      "終わった項目2件（afkctl list --done）",
    );
  });

  test("counts no finished items for a product that has none", () => {
    const list = {
      items: [summary({ number: 1, title: "a", productId: "p-store" })],
      doneCount: 5,
      doneCountByProduct: {},
    };

    expect(unfinishedNotice(toSafe(list), toSafe(STORE))).toBeUndefined();
  });

  test.each<[string, WorkItemStatus | undefined, boolean, string]>([
    ["a status", "failed", false, "失敗の作業項目はありません。"],
    [
      "a status of a product",
      "paused",
      true,
      "このプロダクトの一時停止の作業項目はありません。",
    ],
  ])(
    "tells that no item has the status although others exist (%s)",
    (_case, status, inProduct, text) => {
      const empty = { items: [], doneCount: 4, doneCountByProduct: {} };

      expect(
        unfinished(empty, [STORE], PLAIN, {
          ...(inProduct ? { product: STORE } : {}),
          ...(status === undefined ? {} : { status }),
        }),
      ).toEqual([text]);
    },
  );

  test("points to the finished items", () => {
    const list = {
      items: [summary({ number: 1, title: "a" })],
      doneCount: 7,
      doneCountByProduct: {},
    };

    expect(unfinishedNotice(toSafe(list), undefined)).toBe(
      "終わった項目7件（afkctl list --done）",
    );
  });

  test("leaves the pointer out when the list is empty", () => {
    const empty = { items: [], doneCount: 7, doneCountByProduct: {} };

    expect(unfinishedNotice(toSafe(empty), undefined)).toBeUndefined();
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

    const lines = unfinished(list, [], { ...PLAIN, width: 40 }, undefined);

    expect(lines[1]).toBe("  AFK-1  機能  とても長いタイ…   12月4日");
  });

  test("tells that there are no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(unfinished(empty, [], PLAIN)).toEqual([
      "作業項目はまだありません。",
    ]);
  });

  test("tells that only the finished items remain", () => {
    const empty = { items: [], doneCount: 4, doneCountByProduct: {} };

    expect(unfinished(empty, [], PLAIN)).toEqual([
      "終わっていない作業項目はありません。",
    ]);
  });

  test("tells that a product has no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(unfinished(empty, [STORE], PLAIN, { product: STORE })).toEqual([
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

    const lines = unfinished(list, [], { ...PLAIN, style });

    expect(lines.slice(0, 2)).toEqual([
      "\u001b[31m✗\u001b[39m \u001b[1m失敗\u001b[22m \u001b[2m1\u001b[22m",
      "  \u001b[2mAFK-1\u001b[22m  機能  a  \u001b[2m12月4日\u001b[22m",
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

    expect(finished(page, [], PLAIN)).toEqual([
      "AFK-5  完了  終わった  12月5日",
      "AFK-4  中止  やめた",
    ]);
  });

  test("marks a done item with a check and a canceled item with a dash on a terminal", () => {
    const page = {
      items: [
        summary({ number: 5, title: "終わった", status: "done" }),
        summary({ number: 4, title: "やめた", status: "canceled" }),
      ],
      hasMore: false,
    };

    expect(finished(page, [], MARKED).map((line) => line.slice(7, 11))).toEqual(
      ["✓ 完了", "- 中止"],
    );
  });

  test("paints the marks of the finished items and leaves the label plain", () => {
    const page = {
      items: [summary({ number: 5, title: "終わった", status: "done" })],
      hasMore: false,
    };

    expect(
      finished(page, [], { ...PLAIN, style: createStyle(true) })[0],
    ).toContain("\u001b[32m✓\u001b[39m 完了");
  });

  test("says that --limit can show older items", () => {
    expect(finishedNotice("limit", 1000)).toBe(
      "さらに古い項目があります。--limit で件数を増やせます。",
    );
  });

  test("says what the ceiling is when --limit cannot show older items", () => {
    expect(finishedNotice("ceiling", 1000)).toBe(
      "新しい1000件までを読みました。それより古い項目は一覧に出せません。",
    );
  });

  test("says nothing when there are no older items", () => {
    expect(finishedNotice(undefined, 1000)).toBeUndefined();
  });

  test("tells that nothing is finished", () => {
    expect(
      finished({ items: [], hasMore: false }, [], PLAIN, { inProduct: true }),
    ).toEqual(["このプロダクトの終了した作業項目はまだありません。"]);
  });

  test("tells that no finished item has the status", () => {
    expect(
      finished({ items: [], hasMore: false }, [], PLAIN, { status: "done" }),
    ).toEqual(["完了の作業項目はありません。"]);
  });
});
