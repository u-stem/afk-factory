import { describe, expect, test } from "bun:test";

import {
  LIST_SECTION_LABELS,
  listSectionsOf,
} from "@/client/features/work-items/lib/list-sections";
import {
  leftover,
  summary,
} from "@/client/features/work-items/lib/summary.test-support";

type Input = Parameters<typeof listSectionsOf>[0];

function sections(input: Partial<Input>) {
  return listSectionsOf({
    items: [],
    recent: [],
    leftovers: [],
    scope: { productId: undefined, matches: undefined },
    now: Date.parse("2026-12-22T00:00:00.000Z"),
    fixLimit: 2,
    factory: undefined,
    ...input,
  });
}

// 区切りごとの、行の ID。
function ids(input: Partial<Input>) {
  return sections(input).map(({ id, views }) => [
    id,
    views.map((view) => view.id),
  ]);
}

// 終わった仕事 `work` の、動いている監査。
const AUDIT = summary("audit", {
  kind: "investigation",
  source: "audit",
  status: "running",
  origin: {
    id: "work",
    number: 9,
    title: "The work",
    status: "done",
    productId: "p-1",
    parent: null,
  },
});

describe("listSectionsOf", () => {
  test("lists the work by who moves next, and the finished one last", () => {
    expect(
      ids({
        items: [
          summary("queued"),
          summary("held", { status: "on_hold" }),
          summary("running", { status: "running" }),
          summary("failed", { status: "failed", turn: "failure" }),
        ],
        recent: [summary("finished", { status: "done" })],
      }),
    ).toEqual([
      ["turn", ["failed"]],
      ["live", ["running"]],
      ["todo", ["queued"]],
      ["held", ["held"]],
      ["recent", ["finished"]],
    ]);
  });

  test("shows nothing when there is nothing", () => {
    expect(ids({})).toEqual([]);
  });

  test("puts the Issues that are left open after the other turns", () => {
    expect(
      ids({
        items: [summary("failed", { status: "failed", turn: "failure" })],
        leftovers: [leftover("left")],
      }),
    ).toEqual([["turn", ["failed", "left"]]]);
  });

  test("does not hide the Issue that is left open behind the result of the audit", () => {
    const audit = { ...AUDIT, status: "reported", turn: "report" } as const;

    expect(ids({ items: [audit], leftovers: [leftover("work")] })).toEqual([
      ["turn", ["audit", "work"]],
    ]);
  });

  test("does not list the work that asks for something among the finished ones", () => {
    expect(
      ids({
        recent: [
          summary("left", { status: "done" }),
          summary("other", { status: "done" }),
        ],
        leftovers: [leftover("left")],
      }),
    ).toEqual([
      ["turn", ["left"]],
      ["recent", ["other"]],
    ]);
  });

  test("keeps the finished ones, and the way to the history, when all of them ask for something", () => {
    expect(
      ids({
        recent: [summary("left", { status: "done" })],
        leftovers: [leftover("left")],
      }),
    ).toEqual([
      ["turn", ["left"]],
      ["recent", ["left"]],
    ]);
  });

  test("lists only the newest finished ones", () => {
    const recent = ["1", "2", "3", "4", "5", "6"].map((id) =>
      summary(id, { status: "done" }),
    );

    expect(ids({ recent })).toEqual([["recent", ["1", "2", "3", "4", "5"]]]);
  });

  test("does not ask about an Issue that the factory is closing", () => {
    expect(ids({ leftovers: [leftover("left", "closing")] })).toEqual([]);
  });

  test("keeps only the work of the product", () => {
    expect(
      ids({
        items: [summary("here"), summary("there", { productId: "p-2" }), AUDIT],
        scope: { productId: "p-2", matches: undefined },
      }),
    ).toEqual([["todo", ["there"]]]);
  });

  describe("with a filter", () => {
    const matching = (...matches: string[]) => ({
      scope: { productId: undefined, matches: new Set(matches) },
    });

    test("keeps only the work that matches", () => {
      expect(
        ids({
          items: [summary("one"), summary("two")],
          leftovers: [leftover("left"), leftover("other")],
          ...matching("two", "left"),
        }),
      ).toEqual([
        ["turn", ["left"]],
        ["todo", ["two"]],
      ]);
    });

    test("keeps the parent of a sub-item that matches", () => {
      const children = [
        { id: "child", number: 2, title: "Child", status: "todo" as const },
      ];
      expect(
        ids({
          items: [
            summary("parent", {
              status: "awaiting_children",
              children,
              childrenProgress: {
                done: 0,
                total: 1,
                stalled: false,
                trashed: false,
              },
            }),
            summary("child", {
              parent: {
                id: "parent",
                number: 1,
                title: "Parent",
                status: "awaiting_children",
              },
            }),
          ],
          ...matching("child"),
        }),
      ).toEqual([["live", ["parent"]]]);
    });

    test("keeps the work whose review matches", () => {
      expect(
        ids({
          items: [
            summary("work", { status: "in_review", turn: "pull_request" }),
            summary("review", {
              kind: "review",
              status: "running",
              origin: {
                id: "work",
                number: 1,
                title: "Work",
                status: "in_review",
                productId: "p-1",
                parent: null,
              },
            }),
          ],
          ...matching("review"),
        }),
      ).toEqual([["turn", ["work"]]]);
    });

    test("adds only the running audit that matches to the finished work", () => {
      const input = { items: [AUDIT], recent: [summary("other")] };
      expect([
        ids({ ...input, ...matching("audit") }),
        ids({ ...input, ...matching() }),
      ]).toEqual([[["recent", ["other", "work"]]], [["recent", ["other"]]]]);
    });

    test("shows the audit of a finished work that matches by itself", () => {
      const [recent] = sections({
        items: [AUDIT],
        recent: [summary("work", { status: "done" })],
        ...matching(),
      });

      expect(recent?.views.map(({ state }) => state?.label)).toEqual(["監査"]);
    });
  });

  test("shows the audit in the row of the finished work", () => {
    const [recent] = sections({
      items: [AUDIT],
      recent: [summary("work", { status: "done" }), summary("other")],
    });

    expect(recent?.views.map(({ id, state }) => [id, state?.label])).toEqual([
      ["work", "監査"],
      ["other", undefined],
    ]);
  });

  test("adds the finished work whose audit runs when it is not among the newest", () => {
    expect(
      ids({ items: [AUDIT], recent: [summary("other", { status: "done" })] }),
    ).toEqual([["recent", ["other", "work"]]]);
  });

  test("does not speak of the queue of another product", () => {
    const list = sections({
      items: [
        summary("running", { status: "running" }),
        summary("queued", { productId: "p-2" }),
      ],
      scope: { productId: "p-1", matches: undefined },
      factory: { autoRun: false, updatePending: null },
    });

    expect(list.map(({ note }) => note)).toEqual([undefined]);
  });

  test("says beside the queue that nothing starts while auto-run is off", () => {
    const list = sections({
      items: [summary("queued"), summary("running", { status: "running" })],
      factory: { autoRun: false, updatePending: null },
    });

    expect(list.map(({ id, note }) => [id, note])).toEqual([
      ["live", undefined],
      ["todo", "自動進行が切れているため着手されません"],
    ]);
  });
});

test("names the sections in the order of the screen", () => {
  expect(Object.values(LIST_SECTION_LABELS)).toEqual([
    "要対応",
    "進行中",
    "着手待ち",
    "止めているもの",
    "最近終了したもの",
  ]);
});
