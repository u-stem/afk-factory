import { describe, expect, test } from "bun:test";

import {
  type FilterCondition,
  WORK_ONLY,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import {
  conditionText,
  filterButtonText,
  filterOptionsOf,
  showsConditions,
} from "@/client/features/work-items/lib/work-filter-text";

const NOW = new Date("2026-12-28T03:00:00.000Z");
const STORE = "01a2b0f0-b18c-73db-b95b-4a817adcf8c1";
const GONE = "01a2b0f0-b18c-73db-b95b-4a817adcf8c2";
const PRODUCTS = [
  { id: STORE, name: "ストア", repositories: ["acme/web", "acme/api"] },
];

function labels(
  field: Parameters<typeof filterOptionsOf>[0],
  filter: WorkFilter = [],
  view: "open" | "history" = "open",
) {
  return filterOptionsOf(field, { filter, products: PRODUCTS, view }).map(
    ({ label }) => label,
  );
}

describe("filterOptionsOf", () => {
  test("offers only the finished statuses in the history", () => {
    expect(labels("status", [], "history")).toEqual(["完了", "中止"]);
  });

  test("offers only the unfinished statuses in the list", () => {
    expect(labels("status")).toEqual([
      "入力待ち",
      "確認待ち",
      "失敗",
      "進行中",
      "サブタスクの完了待ち",
      "マージ後の CI 待ち",
      "着手待ち",
      "一時停止",
      "保留",
    ]);
  });

  test("puts the two statuses of one name in one option", () => {
    expect(
      filterOptionsOf("status", {
        filter: [],
        products: [],
        view: "open",
      }).find(({ label }) => label === "確認待ち")?.values,
    ).toEqual(["in_review", "reported"]);
  });

  test("keeps a chosen status that the screen does not list", () => {
    expect(
      labels("status", [{ field: "status", values: ["failed"] }], "history"),
    ).toEqual(["失敗", "完了", "中止"]);
  });

  test("offers the products and the undecided one", () => {
    expect(labels("product")).toEqual(["ストア", "未定"]);
  });

  test("offers the repositories in the order of their names", () => {
    expect(labels("repository")).toEqual(["acme/api", "acme/web"]);
  });

  test("keeps what was chosen and is gone", () => {
    expect([
      labels("product", [{ field: "product", values: [GONE] }]).at(-1),
      labels("repository", [{ field: "repository", values: ["a/b"] }]).at(-1),
    ]).toEqual(["削除したプロダクト", "a/b"]);
  });
});

describe("conditionText", () => {
  test.each<[FilterCondition, string | undefined, string]>([
    [{ field: "kind", values: ["bug", "chore"] }, "種別", "不具合、改善"],
    [
      { field: "kind", values: ["bug", "chore", "review", "setup"] },
      "種別",
      "不具合、改善 ほか2つ",
    ],
    [{ field: "source", values: ["ui"], not: true }, "追加元", "画面 以外"],
    [
      { field: "status", values: ["in_review", "reported"] },
      "状態",
      "確認待ち",
    ],
    [
      { field: "caution", values: ["present", "none"] },
      "注意が必要な変更",
      "あり、記録なし",
    ],
    [{ field: "documents", values: ["none"] }, "流れ", "どちらもなし"],
    [{ field: "product", values: [STORE, null] }, "プロダクト", "ストア、未定"],
    [{ field: "title", text: "クーポン" }, "タイトル", "「クーポン」"],
    [{ field: "cost", min: 1 }, "費用", "$1 以上"],
    [{ field: "cost", max: 0.5 }, "費用", "$0.5 以下"],
    [{ field: "cost", min: 1, max: 5 }, "費用", "$1〜$5"],
    [{ field: "finished", within: 1 }, "終了日", "今日"],
    [{ field: "finished", within: 30 }, "終了日", "30日以内"],
    [{ field: "created", since: "2026-12-01" }, "登録日", "12月1日 から"],
    [
      { field: "created", until: "2025-12-31" },
      "登録日",
      "2025年12月31日 まで",
    ],
    [
      { field: "created", since: "2026-12-01", until: "2026-12-28" },
      "登録日",
      "12月1日〜12月28日",
    ],
    [
      { field: "created", since: "2026-12-01", until: "2026-12-01" },
      "登録日",
      "12月1日",
    ],
    [{ field: "issue", is: true }, undefined, "元の Issue がある"],
    [{ field: "routine", is: false }, undefined, "レビューと監査を除く"],
  ])("writes %o", (condition, name, value) => {
    expect(conditionText(condition, PRODUCTS, NOW)).toEqual({ name, value });
  });
});

test.each([
  ["open", [], "絞り込む"],
  ["history", [], "すべて"],
  ["open", WORK_ONLY, "作業"],
  ["history", [{ field: "issue", is: true }], "絞り込み中"],
] as const)("names the button of %s for %o", (view, filter, expected) => {
  expect(filterButtonText(filter, view, undefined)).toBe(expected);
});

test("names the button after the saved filter", () => {
  expect(filterButtonText(WORK_ONLY, "history", "Bugs")).toBe("Bugs");
});

test.each([
  [[], false],
  [WORK_ONLY, false],
  [[...WORK_ONLY, { field: "issue", is: true }], true],
] as const)(
  "decides whether the conditions of %o are listed",
  (filter, expected) => {
    expect(showsConditions(filter)).toBe(expected);
  },
);
