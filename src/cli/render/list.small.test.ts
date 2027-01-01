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
import { STATUS_LABELS } from "@/shared/work-item-labels";
import type { SectionFactory } from "@/shared/work-item-sections";

const UPDATE_PENDING =
  "新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています";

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
    statuses?: readonly WorkItemStatus[];
    factory?: SectionFactory;
  } = {},
) {
  return renderUnfinished(toSafe(list), toSafe(products), env, {
    product: filter.product === undefined ? undefined : toSafe(filter.product),
    status:
      filter.statuses === undefined
        ? undefined
        : {
            statuses: filter.statuses,
            byLabel: true,
            name: filter.statuses.map((one) => STATUS_LABELS[one]).join("、"),
          },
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
  // 出力のうち、見出しの行だけを選ぶ。
  const headings = (lines: readonly string[]) =>
    lines.filter((line) => line !== "" && !line.startsWith("  "));

  const listed = (...items: WorkItemList["items"]): WorkItemList => ({
    items,
    doneCount: 0,
    doneCountByProduct: {},
  });

  // 番号と題を持つ、親か元のタスクへのリンク。
  const linkTo = (
    { id, number, title }: WorkItemList["items"][number],
    status: WorkItemStatus,
  ) => ({ id, number, title, status });

  const run = (
    overrides: Partial<NonNullable<WorkItemList["items"][number]["run"]>>,
  ): NonNullable<WorkItemList["items"][number]["run"]> => ({
    phase: "verifying",
    fixCount: 0,
    result: "running",
    failureKind: null,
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
    ...overrides,
  });

  test("groups the work by whose turn it is in the order of the screen", () => {
    const list = listed(
      summary({ number: 3, title: "待つタスク" }),
      summary({
        number: 1,
        title: "壊れたタスク",
        status: "failed",
        run: run({ result: "failed", failureKind: "checks_failed" }),
      }),
      summary({
        number: 7,
        title: "動くタスク",
        status: "running",
        run: run({}),
      }),
      summary({ number: 12, title: "保留のタスク", status: "on_hold" }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "要対応 1",
      "   AFK-1  壊れたタスク  失敗",
      "          検証が通りませんでした",
      "",
      "進行中 1",
      "   AFK-7  動くタスク    検証",
      "",
      "着手待ち 1  上から順に着手します",
      "   AFK-3  待つタスク",
      "",
      "止めているもの 1",
      "  AFK-12  保留のタスク  保留",
    ]);
  });

  test("puts the items that wait for their start time at the end of the queue, the earliest first", () => {
    const list = listed(
      summary({
        number: 4,
        title: "後のタスク",
        startAfter: "2026-12-24T08:00:00.000Z",
        startBlocker: "scheduled",
      }),
      summary({ number: 3, title: "待つタスク" }),
      summary({
        number: 5,
        title: "先のタスク",
        startAfter: "2026-12-23T00:00:00.000Z",
        startBlocker: "scheduled",
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "着手待ち 3  上から順に着手します",
      "  AFK-3  待つタスク",
      "  AFK-5  先のタスク",
      "         12月23日 9:00 から",
      "  AFK-4  後のタスク",
      "         12月24日 17:00 から",
    ]);
  });

  test("names the status of an item that waits for the person as usual", () => {
    const list = listed(
      summary({ number: 1, title: "調べた", status: "reported" }),
    );

    expect(unfinished(list, [], PLAIN)[1]).toBe("  AFK-1  調べた  確認待ち");
  });

  test("leaves out that a pull request needs caution", () => {
    const list = listed(
      summary({
        number: 1,
        title: "直した",
        status: "in_review",
        cautioned: true,
        run: run({
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/acme/store/pull/34",
        }),
      }),
    );

    expect(unfinished(list, [], PLAIN)[2]).toBe("         PR #34");
  });

  test.each([
    ["a conflict", { pullRequestConflicting: true }, "PR #34"],
    ["a failed CI", { pullRequestCiFailed: true }, "PR #34"],
    [
      "the repair of the CI",
      { factoryWait: { reason: "ci_repairing", reviewNumber: null } },
      "PR #34",
    ],
    [
      "a review",
      { factoryWait: { reason: "reviewing", reviewNumber: 125 } },
      "PR #34 · AFK-125 でレビューしています",
    ],
  ] as const)(
    "adds to the state only what it does not say (%s)",
    (_case, overrides, note) => {
      const list = listed(
        summary({
          number: 1,
          title: "直した",
          status: "in_review",
          run: run({
            result: "succeeded",
            prNumber: 34,
            prUrl: "https://github.com/acme/store/pull/34",
          }),
          ...overrides,
        }),
      );

      expect(unfinished(list, [], PLAIN)[2]).toBe(`         ${note}`);
    },
  );

  test("tells the stage where the person stopped the work, without the time it took", () => {
    const list = listed(
      summary({
        number: 1,
        title: "止めた",
        status: "paused",
        run: run({ pauseReason: "user", activeMs: 480_000 }),
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "止めているもの 1",
      "  AFK-1  止めた  一時停止",
      "         検証",
    ]);
  });

  test("calls a design that waits for the person the same as the screen does", () => {
    const list = listed(
      summary({
        number: 1,
        title: "設計を見る",
        status: "paused",
        turn: "approval",
        run: run({ pauseReason: "design_review" }),
      }),
    );

    expect(unfinished(list, [], PLAIN)[1]).toBe(
      "  AFK-1  設計を見る  確認待ち",
    );
  });

  test("keeps the change of the Issue under a running item", () => {
    const list = listed(
      summary({
        number: 1,
        title: "動くタスク",
        status: "running",
        run: run({}),
        issueChanged: true,
      }),
    );

    expect(unfinished(list, [], PLAIN)[2]).toBe(
      "         元の Issue が変わりました",
    );
  });

  test("keeps the change of the Issue under a parent and under an item whose review needs the person", () => {
    const work = summary({
      number: 1,
      title: "見る PR",
      status: "in_review",
      turn: "pull_request",
      issueChanged: true,
    });
    const list = listed(
      work,
      summary({
        number: 2,
        kind: "review",
        status: "reported",
        turn: "report",
        origin: { ...linkTo(work, "in_review"), productId: null, parent: null },
      }),
      summary({
        number: 3,
        title: "分けた親",
        status: "awaiting_children",
        childrenProgress: { done: 0, total: 0, stalled: false, trashed: false },
        issueChanged: true,
      }),
    );

    const notes = unfinished(list, [], PLAIN).filter((line) =>
      line.includes("元の Issue が変わりました"),
    );

    expect(notes.map((line) => line.trim())).toEqual([
      "レビュー AFK-2 · 元の Issue が変わりました",
      "元の Issue が変わりました",
    ]);
  });

  test("tells why the work that the person stopped cannot go on", () => {
    const list = listed(
      summary({
        number: 1,
        status: "paused",
        run: run({ pauseReason: "user" }),
        startBlocker: "archived",
      }),
    );

    expect(unfinished(list, [], PLAIN).at(-1)?.trim()).toBe(
      "リポジトリがアーカイブされています",
    );
  });

  test("puts the sub-items that move under their parent", () => {
    const parent = summary({
      number: 1,
      title: "分けた親",
      status: "awaiting_children",
      childrenProgress: { done: 1, total: 3, stalled: false, trashed: false },
    });
    const link = linkTo(parent, "awaiting_children");
    const list = listed(
      parent,
      summary({
        number: 3,
        title: "動く分",
        status: "running",
        run: run({}),
        parent: link,
      }),
      summary({ number: 4, title: "次の分", parent: link }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "進行中 1",
      "  AFK-1  分けた親  1 / 3 完了",
      "  AFK-3  └ 動く分  検証",
    ]);
  });

  test("names the parent of a sub-item that waits for the person", () => {
    const parent = summary({
      number: 1,
      title: "分けた親",
      status: "awaiting_children",
      childrenProgress: { done: 1, total: 2, stalled: true, trashed: false },
    });
    const list = listed(
      parent,
      summary({
        number: 3,
        title: "壊れた分",
        status: "failed",
        run: run({ result: "failed", failureKind: "checks_failed" }),
        parent: linkTo(parent, "awaiting_children"),
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "要対応 1",
      "  AFK-3  壊れた分  失敗",
      "         AFK-1 のサブタスク · 検証が通りませんでした",
      "",
      "進行中 1",
      "  AFK-1  分けた親  1 / 2 完了",
    ]);
  });

  test("tells why a parent waits for the person", () => {
    const list = listed(
      summary({
        number: 1,
        title: "分けた親",
        status: "awaiting_children",
        childrenProgress: { done: 1, total: 2, stalled: true, trashed: false },
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "要対応 1",
      "  AFK-1  分けた親  1 / 2 完了",
      "         失敗か中止のサブタスクがあるため、自動では完了にしません",
    ]);
  });

  test("lets the item speak for the result of its review", () => {
    const origin = summary({ number: 1, title: "直した", status: "in_review" });
    const list = listed(
      origin,
      summary({
        number: 2,
        title: "PR のレビュー",
        kind: "review",
        status: "reported",
        origin: {
          ...linkTo(origin, "in_review"),
          productId: null,
          parent: null,
        },
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "要対応 1",
      "  AFK-1  直した  レビューの結果",
      "         レビュー AFK-2",
    ]);
  });

  test("tells why the audit that speaks for its item stopped", () => {
    const origin = summary({ number: 1, title: "直した", status: "done" });
    const list = listed(
      summary({
        number: 2,
        title: "監査",
        kind: "investigation",
        source: "audit",
        status: "failed",
        run: run({ result: "failed", failureKind: "time_exceeded" }),
        origin: { ...linkTo(origin, "done"), productId: null, parent: null },
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "要対応 1",
      "  AFK-1  直した  監査の失敗",
      "         監査 AFK-2 · 時間の上限に達しました",
    ]);
  });

  test("lists the finished work whose audit runs at the end of the work in progress", () => {
    const origin = summary({ number: 1, title: "直した", status: "done" });
    const list = listed(
      summary({
        number: 2,
        title: "監査",
        kind: "investigation",
        source: "audit",
        status: "running",
        run: run({}),
        origin: { ...linkTo(origin, "done"), productId: null, parent: null },
      }),
      summary({
        number: 3,
        title: "動くタスク",
        status: "running",
        run: run({}),
      }),
    );

    expect(unfinished(list, [], PLAIN)).toEqual([
      "進行中 2",
      "  AFK-3  動くタスク  検証",
      "  AFK-1  直した      監査",
      "         監査 AFK-2",
    ]);
  });

  test("gives every item its own row when it is narrowed by the status", () => {
    const origin = summary({ number: 1, title: "直した", status: "in_review" });
    const list = listed(
      origin,
      summary({
        number: 2,
        title: "PR のレビュー",
        kind: "review",
        status: "reported",
        origin: {
          ...linkTo(origin, "in_review"),
          productId: null,
          parent: null,
        },
      }),
    );

    expect(
      unfinished(list, [], PLAIN, { statuses: ["in_review", "reported"] }),
    ).toEqual([
      "要対応 2",
      "  AFK-1  直した         確認待ち",
      "  AFK-2  PR のレビュー  確認待ち",
      "         AFK-1 のレビュー · レビューの結果が出ました",
    ]);
  });

  test("finds the section of a parent from all its sub-items when it is narrowed by the status", () => {
    const parent = summary({
      number: 1,
      title: "分けた親",
      status: "awaiting_children",
      childrenProgress: { done: 0, total: 1, stalled: true, trashed: false },
    });
    const list = listed(
      parent,
      summary({
        number: 2,
        title: "壊れた分",
        status: "failed",
        parent: linkTo(parent, "awaiting_children"),
      }),
    );

    expect(
      unfinished(list, [], PLAIN, { statuses: ["awaiting_children"] }),
    ).toEqual(["進行中 1", "  AFK-1  分けた親  0 / 1 完了"]);
  });

  test("keeps only the work of the product", () => {
    const list = listed(
      summary({ number: 1, title: "a", productId: "p-store" }),
      summary({ number: 2, title: "b" }),
    );

    expect(unfinished(list, [STORE], PLAIN, { product: STORE })).toEqual([
      "着手待ち 1  上から順に着手します",
      "  AFK-1  a  ストア",
    ]);
  });

  test("marks the headings and the states on a terminal", () => {
    const list = listed(
      summary({ number: 4, title: "待つタスク" }),
      summary({
        number: 1,
        title: "直した",
        status: "in_review",
        pullRequestConflicting: true,
      }),
      summary({ number: 6, title: "動くタスク", status: "running" }),
      summary({ number: 3, title: "マージした", status: "merge_checking" }),
      summary({ number: 9, title: "保留", status: "on_hold" }),
    );

    expect(unfinished(list, [], MARKED)).toEqual([
      "! 要対応 1",
      "  AFK-1  直した      ! 衝突",
      "",
      "› 進行中 2",
      "  AFK-6  動くタスク  › 進行中",
      "  AFK-3  マージした  - マージ後の CI",
      "         マージの後の CI を待っています",
      "",
      "- 着手待ち 1  上から順に着手します",
      "  AFK-4  待つタスク",
      "",
      "- 止めているもの 1",
      "  AFK-9  保留        - 保留",
    ]);
  });

  test("says nothing starts in the queue while auto-run is off", () => {
    const list = listed(summary({ number: 1, title: "a" }));

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: false, updatePending: null },
      })[0],
    ).toBe("着手待ち 1  自動進行が無効のため着手されません");
  });

  test("says nothing starts at the work in progress when only its next part waits", () => {
    const parent = summary({
      number: 1,
      title: "分けた親",
      status: "awaiting_children",
      childrenProgress: { done: 1, total: 2, stalled: false, trashed: false },
    });
    const list = listed(
      parent,
      summary({
        number: 2,
        title: "次の分",
        parent: linkTo(parent, "awaiting_children"),
      }),
    );

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: false, updatePending: null },
      })[0],
    ).toBe("進行中 1  自動進行が無効のため着手されません");
  });

  test("keeps the usual note of the queue while auto-run is on", () => {
    const list = listed(summary({ number: 1, title: "a" }));

    expect(
      unfinished(list, [], PLAIN, {
        factory: { autoRun: true, updatePending: null },
      })[0],
    ).toBe("着手待ち 1  上から順に着手します");
  });

  test("says the queue waits for an automatic update", () => {
    const list = listed(summary({ number: 1, title: "a" }));

    expect(
      headings(
        unfinished(list, [], PLAIN, {
          factory: { autoRun: true, updatePending: UPDATE_PENDING },
        }),
      ),
    ).toEqual([`着手待ち 1  ${UPDATE_PENDING}`]);
  });

  test.each([
    ["an item without a product", null],
    ["a product that is not listed", "gone"],
  ])("leaves the product column empty for %s", (_case, productId) => {
    const list = listed(
      summary({
        number: 1,
        title: "a",
        productId: "p-store",
        status: "failed",
      }),
      summary({ number: 2, title: "b", productId, status: "failed" }),
    );

    expect(unfinished(list, [STORE], PLAIN)).toEqual([
      "要対応 2",
      "  AFK-1  a  ストア  失敗",
      "  AFK-2  b          失敗",
    ]);
  });

  test("counts the finished items of the product it was narrowed to", () => {
    const list = {
      items: [summary({ number: 1, title: "a", productId: "p-store" })],
      doneCount: 5,
      doneCountByProduct: { "p-store": 2 },
    };

    expect(unfinishedNotice(toSafe(list), toSafe(STORE))).toBe(
      "終わったタスク2件（afktory list --done）",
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
    ["a status", "failed", false, "失敗のタスクはありません。"],
    [
      "a status of a product",
      "paused",
      true,
      "このプロダクトの一時停止のタスクはありません。",
    ],
  ])(
    "tells that no item has the status although others exist (%s)",
    (_case, status, inProduct, text) => {
      const empty = { items: [], doneCount: 4, doneCountByProduct: {} };

      expect(
        unfinished(empty, [STORE], PLAIN, {
          ...(inProduct ? { product: STORE } : {}),
          ...(status === undefined ? {} : { statuses: [status] }),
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
      "終わったタスク7件（afktory list --done）",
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

    expect(lines[1]).toBe("  AFK-1  とても長いタイトルをここに書…");
  });

  test("tells that there are no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(unfinished(empty, [], PLAIN)).toEqual(["タスクはまだありません。"]);
  });

  test("tells that only the finished items remain", () => {
    const empty = { items: [], doneCount: 4, doneCountByProduct: {} };

    expect(unfinished(empty, [], PLAIN)).toEqual([
      "タスクはすべて終了しています。",
    ]);
  });

  test("tells that a product has no items", () => {
    const empty = { items: [], doneCount: 0, doneCountByProduct: {} };

    expect(unfinished(empty, [STORE], PLAIN, { product: STORE })).toEqual([
      "このプロダクトのタスクはまだありません。",
    ]);
  });

  test("colors the heading of the work that waits for the person as a thing to do, not as an error", () => {
    const list = listed(summary({ number: 1, title: "a", status: "failed" }));

    const lines = unfinished(list, [], { ...PLAIN, style: createStyle(true) });

    expect(lines.slice(0, 2)).toEqual([
      "\u001b[33m!\u001b[39m \u001b[1m要対応\u001b[22m \u001b[2m1\u001b[22m",
      "  \u001b[2mAFK-1\u001b[22m  a  \u001b[31m✗\u001b[39m 失敗",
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
      "さらに古いタスクがあります。--limit で件数を増やせます。",
    );
  });

  test("says what the ceiling is when --limit cannot show older items", () => {
    expect(finishedNotice("ceiling", 1000)).toBe(
      "新しい1000件までを読みました。それより古いタスクは一覧に表示できません。",
    );
  });

  test("says nothing when there are no older items", () => {
    expect(finishedNotice(undefined, 1000)).toBeUndefined();
  });

  test("tells that nothing is finished", () => {
    expect(
      finished({ items: [], hasMore: false }, [], PLAIN, { inProduct: true }),
    ).toEqual(["このプロダクトの終了したタスクはまだありません。"]);
  });

  test("tells that no finished item has the status", () => {
    expect(
      finished({ items: [], hasMore: false }, [], PLAIN, { status: "done" }),
    ).toEqual(["完了のタスクはありません。"]);
  });
});
