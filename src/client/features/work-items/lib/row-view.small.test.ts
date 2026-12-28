import { describe, expect, test } from "bun:test";

import {
  finishedRowView,
  leftoverRowView,
  openRowView,
} from "@/client/features/work-items/lib/row-view";
import {
  leftover,
  summary,
} from "@/client/features/work-items/lib/summary.test-support";
import type { WorkItemSummary } from "@/shared/api-types";
import type { WorkRow, WorkSectionId } from "@/shared/work-rows";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");

function context(items: readonly WorkItemSummary[] = []) {
  return {
    items: new Map(items.map((item) => [item.id, item])),
    now: NOW,
    fixLimit: 2,
  };
}

function view(
  row: Partial<WorkRow<WorkItemSummary>> & { readonly item: WorkItemSummary },
  section: WorkSectionId | "finished",
  items: readonly WorkItemSummary[] = [],
) {
  return openRowView(
    {
      work: row.item,
      parent: null,
      children: [],
      issueChanged: row.item.issueChanged,
      ...row,
    },
    section,
    context(items),
  );
}

const PARENT = summary("parent", {
  status: "awaiting_children",
  splitParent: true,
  childrenProgress: { done: 1, total: 3, stalled: true, trashed: false },
  children: [
    { id: "first", number: 2, title: "Title of first", status: "done" },
    { id: "second", number: 3, title: "Title of second", status: "running" },
    { id: "third", number: 4, title: "Title of third", status: "canceled" },
    { id: "fourth", number: 5, title: "Title of fourth", status: "in_review" },
  ],
});

describe("openRowView", () => {
  test("shows the state, the reason and the next action of a turn", () => {
    const item = summary("work", {
      status: "failed",
      turn: "failure",
      issueChanged: true,
    });

    expect(view({ item }, "turn")).toMatchObject({
      id: "work",
      title: "Title of work",
      state: { mark: "failed", label: "失敗" },
      reason: "元の Issue が変わりました",
      action: { label: "原因を見る" },
    });
  });

  test("keeps the work in the row, and opens the review that needs the person", () => {
    const item = summary("review", {
      kind: "review",
      status: "reported",
      turn: "report",
    });
    const work = {
      id: "work",
      number: 9,
      title: "The work",
      productId: "p-1",
    };

    expect(view({ item, work }, "turn")).toMatchObject({
      id: "work",
      number: 9,
      title: "The work",
      state: { label: "レビューの結果" },
      link: { params: { id: "review" } },
      action: { label: "結果を読む" },
    });
  });

  test("tells that the Issue of the work changed when its review needs the person", () => {
    const item = summary("review", {
      kind: "review",
      status: "reported",
      turn: "report",
    });

    expect(view({ item, issueChanged: true }, "turn").reason).toBe(
      "元の Issue が変わりました",
    );
  });

  test("puts the reason before the change of the Issue", () => {
    const item = summary("work", {
      startBlocker: "no_product",
      issueChanged: true,
    });

    expect(view({ item }, "todo").reason).toBe(
      "プロダクトを選んでください · 元の Issue が変わりました",
    );
  });

  test.each(["todo", "live", "held"] as const)(
    "asks to look at the change of the Issue when nothing else is to do in %s",
    (section) => {
      const item = summary("work", { issueChanged: true });

      expect(view({ item }, section).action).toEqual({
        label: "変更を確かめる",
        target: { kind: "item" },
      });
    },
  );

  test("asks for what the work needs first when its Issue changed too", () => {
    const item = summary("work", {
      startBlocker: "no_product",
      issueChanged: true,
    });

    expect(view({ item }, "todo").action?.label).toBe("編集する");
  });

  test("opens the work, which tells the change, and not the review that runs", () => {
    const item = summary("review", { kind: "review", status: "running" });
    const work = { id: "work", number: 9, title: "The work", productId: null };

    expect(view({ item, work, issueChanged: true }, "live")).toMatchObject({
      link: { to: "/items/$id/runs", params: { id: "work" } },
      action: { label: "変更を確かめる" },
    });
  });

  test("tells that the Issue of a waiting parent changed, and not why it cannot end", () => {
    const item = { ...PARENT, issueChanged: true };

    expect(view({ item }, "live").reason).toBe("元の Issue が変わりました");
  });

  test("names the item that the link opens, to find the row on the way back", () => {
    const work = { id: "work", number: 9, title: "The work", productId: null };

    expect(
      view({ item: summary("review", { kind: "review" }), work }, "turn")
        .itemIds,
    ).toEqual(["work", "review"]);
  });

  test("opens the finished work whose audit runs", () => {
    const item = summary("audit", {
      kind: "investigation",
      source: "audit",
      status: "todo",
    });
    const work = {
      id: "work",
      number: 9,
      title: "The work",
      productId: "p-1",
    };

    expect(view({ item, work }, "finished")).toMatchObject({
      state: { mark: "waiting", label: "監査" },
      link: { to: "/items/$id/runs", params: { id: "work" } },
      action: undefined,
    });
  });

  test("names the parent of a sub-item that stands on its own", () => {
    const parent = {
      id: "parent",
      number: 1,
      title: "The parent",
      status: "awaiting_children",
    } as const;

    expect(view({ item: summary("work"), parent }, "todo").parentTitle).toBe(
      "The parent",
    );
  });

  test("shows the progress of a parent and the sub-items that move", () => {
    const running = summary("second", { status: "running" });

    const row = view(
      {
        item: PARENT,
        children: [
          {
            work: running,
            item: running,
            parent: null,
            children: [],
            issueChanged: false,
          },
        ],
      },
      "live",
      [PARENT, running],
    );

    expect(row).toMatchObject({
      progress: { done: 1, total: 3 },
      reason: undefined,
      children: [{ id: "second", state: { label: "進行中" } }],
    });
  });

  test("lists every sub-item with its state when the parent is opened", () => {
    const running = summary("second", { status: "running" });

    const asking = summary("fourth", {
      status: "in_review",
      turn: "pull_request",
    });

    const row = view({ item: PARENT }, "live", [PARENT, running, asking]);

    expect(row.allChildren.map(({ id, state }) => [id, state?.label])).toEqual([
      ["first", "完了"],
      ["second", "進行中"],
      ["third", "中止"],
      ["fourth", undefined],
    ]);
  });

  test("takes the focus for the finished sub-items, which have no row of their own", () => {
    const row = view({ item: PARENT }, "live", [
      summary("second", { status: "running" }),
      summary("fourth", { status: "in_review" }),
    ]);

    expect(row.itemIds).toEqual(["parent", "first", "third"]);
  });

  test("tells why a parent waits for the person", () => {
    expect(view({ item: PARENT }, "turn")).toMatchObject({
      reason: "失敗か中止のサブタスクがあるため、自動では完了にしません",
      action: { label: "中を確かめる" },
    });
  });

  test("says that the next sub-item waits for its turn", () => {
    const next = summary("second");

    const row = view(
      {
        item: PARENT,
        children: [
          {
            work: next,
            item: next,
            parent: null,
            children: [],
            issueChanged: false,
          },
        ],
      },
      "live",
    );

    expect(row.children[0]?.state).toEqual({
      mark: "waiting",
      label: "着手待ち",
    });
  });

  test("tells when a held item may start, and asks nothing", () => {
    const item = summary("work", {
      status: "on_hold",
      startAfter: "2026-12-24T08:00:00.000Z",
    });

    expect(view({ item }, "held")).toMatchObject({
      state: { label: "保留" },
      starts: expect.stringContaining("から"),
      action: undefined,
    });
  });
});

describe("finishedRowView", () => {
  test("names only the ending that is not the usual one", () => {
    const views = (["done", "canceled"] as const).map((status) =>
      finishedRowView(summary("work", { status }), context()),
    );

    expect(views.map(({ state }) => state?.label)).toEqual([undefined, "中止"]);
  });

  test("folds the sub-items into the parent that ended, and names only the ones that did not end as usual", () => {
    const view = finishedRowView(
      {
        ...PARENT,
        status: "done",
        children: [
          { id: "first", number: 2, title: "Title of first", status: "done" },
          { id: "last", number: 3, title: "Title of last", status: "canceled" },
        ],
      },
      context(),
    );

    expect([
      view.itemIds,
      view.progress,
      view.children,
      view.allChildren.map(({ id, state }) => [id, state?.label]),
    ]).toEqual([
      ["parent", "first", "last"],
      { done: 1, total: 2, ended: true },
      [],
      [
        ["first", undefined],
        ["last", "中止"],
      ],
    ]);
  });

  test("does not offer to open a parent whose sub-items are all in the trash", () => {
    const view = finishedRowView(
      { ...PARENT, status: "canceled", children: [] },
      context(),
    );

    expect(view.progress).toBeNull();
  });

  test("shows how far a parent that is still open has come, and the state of each sub-item", () => {
    const view = finishedRowView(
      PARENT,
      context([summary("second", { status: "running" }), summary("fourth")]),
    );

    expect([
      view.progress,
      view.allChildren.map(({ id, state }) => [id, state?.label]),
    ]).toEqual([
      { done: 1, total: 3, ended: false },
      [
        ["first", "完了"],
        ["second", "進行中"],
        ["third", "中止"],
        ["fourth", "着手待ち"],
      ],
    ]);
  });
});

test("asks what to do with the Issue that is left open", () => {
  expect(leftoverRowView(leftover("work"))).toMatchObject({
    id: "work",
    reason: expect.stringContaining("Issue"),
    action: { label: "残すか選ぶ" },
    link: { to: "/items/$id/runs" },
  });
});
