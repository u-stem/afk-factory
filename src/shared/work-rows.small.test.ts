import { describe, expect, test } from "bun:test";

import type { WorkItemStatus, WorkItemSummary } from "@/shared/api-types";
import {
  WORK_SECTION_LABELS,
  type WorkListItem,
  workListOf,
  type WorkRow,
  type WorkSectionId,
  workSectionNote,
} from "@/shared/work-rows";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const SOON = "2026-12-22T01:00:00.000Z";
const LATER = "2026-12-24T08:00:00.000Z";

type Item = WorkListItem & { readonly status: WorkItemStatus };

function item(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    number: 1,
    title: `Title of ${id}`,
    productId: null,
    kind: "feature",
    status: "todo",
    run: null,
    startAfter: null,
    childrenProgress: null,
    turn: null,
    parent: null,
    origin: null,
    ...overrides,
  };
}

function link(
  id: string,
  status: WorkItemStatus = "awaiting_children",
): NonNullable<WorkItemSummary["parent"]> {
  return { id, number: 1, title: `Title of ${id}`, status };
}

function origin(
  id: string,
  status: WorkItemStatus = "in_review",
  parent: WorkItemSummary["parent"] = null,
): NonNullable<WorkItemSummary["origin"]> {
  return {
    ...link(id, status),
    productId: "product-a",
    parent: parent ?? null,
  };
}

function split(done: number, total: number): Partial<Item> {
  return {
    status: "awaiting_children",
    childrenProgress: { done, total, stalled: false, trashed: false },
  };
}

function pausedRun(
  pauseReason: NonNullable<Item["run"]>["pauseReason"],
  resumeRequested = false,
): Partial<Item> {
  return { status: "paused", run: { pauseReason, resumeRequested } };
}

// 行を、仕事の ID で書く。別のタスクが番を引き受けていれば `<タスク>`、親を添えていれば ` of 親`、サブタスクは `[...]` を続ける。
function text(row: WorkRow<Item>): string {
  const acting = row.item.id === row.work.id ? "" : `<${row.item.id}>`;
  const of = row.parent === null ? "" : ` of ${row.parent.id}`;
  const children =
    row.children.length === 0 ? "" : `[${row.children.map(text).join(",")}]`;
  return `${row.work.id}${acting}${of}${children}`;
}

function read(
  items: readonly Item[],
  options?: { readonly flat: boolean },
): Partial<Record<WorkSectionId | "auditing", readonly string[]>> {
  const { sections, auditing } = workListOf(items, NOW, options);
  return {
    ...Object.fromEntries(
      sections.map(({ id, rows }) => [id, rows.map(text)] as const),
    ),
    ...(auditing.length === 0 ? {} : { auditing: auditing.map(text) }),
  };
}

describe("workListOf", () => {
  test("puts each item where the one who moves next looks", () => {
    expect(
      read([
        item("queued"),
        item("running", { status: "running" }),
        item("held", { status: "on_hold" }),
        item("failed", { status: "failed", turn: "failure" }),
      ]),
    ).toEqual({
      turn: ["failed"],
      live: ["running"],
      todo: ["queued"],
      held: ["held"],
    });
  });

  test("leaves out the sections without a row", () => {
    expect(read([item("queued")])).toEqual({ todo: ["queued"] });
  });

  test("keeps an item that waits for the factory among the ones in progress", () => {
    expect(
      read([
        item("answered", { status: "awaiting_input" }),
        item("reviewed", { status: "in_review" }),
        item("merged", { status: "merge_checking" }),
      ]),
    ).toEqual({ live: ["answered", "reviewed", "merged"] });
  });

  test("puts a design to be confirmed among what waits to be confirmed, before the other stops", () => {
    expect(
      read([
        item("cut off", { ...pausedRun("factory_stopped"), turn: "failure" }),
        item("design", { ...pausedRun("design_review"), turn: "approval" }),
        item("pull request", { status: "in_review", turn: "pull_request" }),
      ]),
    ).toEqual({ turn: ["design", "pull request", "cut off"] });
  });

  test("keeps an item that the person paused with the held ones", () => {
    expect(read([item("paused", pausedRun("user"))])).toEqual({
      held: ["paused"],
    });
  });

  test.each([
    ["the limit of the usage", pausedRun("usage_limit")],
    ["a resume that was asked for", pausedRun("user", true)],
  ])(
    "keeps an item that goes on after %s among the ones in progress",
    (_, run) => {
      expect(read([item("paused", run)])).toEqual({ live: ["paused"] });
    },
  );

  test("orders the turns by what stops the work first, and keeps the order of the list within it", () => {
    expect(
      read([
        item("merged", { status: "merge_checking", turn: "post_merge" }),
        item("approval", { ...pausedRun("design_review"), turn: "approval" }),
        item("second", { status: "in_review", turn: "pull_request" }),
        item("result", { status: "reported", turn: "report" }),
        item("failed", { status: "failed", turn: "failure" }),
        item("question", { status: "awaiting_input", turn: "question" }),
      ]),
    ).toEqual({
      turn: ["question", "failed", "approval", "second", "result", "merged"],
    });
  });

  test("puts the queued items that wait for their start time last, the earliest first", () => {
    expect(
      read([
        item("later", { startAfter: LATER }),
        item("queued"),
        item("soon", { startAfter: SOON }),
      ]),
    ).toEqual({ todo: ["queued", "soon", "later"] });
  });

  test("decides the turn from the status for a server that does not tell it", () => {
    const old = (id: string, overrides: Partial<Item>): Item => ({
      ...item(id, overrides),
      turn: undefined,
      parent: undefined,
      origin: undefined,
    });

    expect(
      read([
        old("failed", { status: "failed" }),
        old("paused", pausedRun("user")),
        old("running", { status: "running" }),
      ]),
    ).toEqual({ turn: ["failed"], live: ["running"], held: ["paused"] });
  });

  test.each([
    [
      "an answered question",
      { status: "awaiting_input", inputState: "queued" },
    ],
    ["a resume that was asked for", pausedRun("factory_stopped", true)],
    ["the limit of the usage", pausedRun("usage_limit")],
    ["a design that is made again", pausedRun("design_redo")],
    ["a mockup that is revised", pausedRun("mockup_redo")],
  ] as const)(
    "asks nobody about %s for a server that does not tell the turn",
    (_, overrides) => {
      expect(
        read([{ ...item("goes-on", overrides), turn: undefined }]),
      ).toEqual({ live: ["goes-on"] });
    },
  );

  describe("reviews and audits", () => {
    test("shows a running review in the row of the item it belongs to", () => {
      expect(
        read([
          item("work", { status: "in_review" }),
          item("review", {
            kind: "review",
            status: "running",
            origin: origin("work"),
          }),
        ]),
      ).toEqual({ live: ["work"] });
    });

    test("lets the row of the item take over the turn of its review", () => {
      expect(
        read([
          item("work", { status: "in_review", turn: "pull_request" }),
          item("review", {
            kind: "review",
            status: "reported",
            turn: "report",
            origin: origin("work"),
          }),
        ]),
      ).toEqual({ turn: ["work<review>"] });
    });

    test("gives a review without an item its own row", () => {
      expect(
        read([item("review", { kind: "review", status: "running" })]),
      ).toEqual({ live: ["review"] });
    });

    test("gives a review its own row when its item is not on the list", () => {
      expect(
        read([
          item("review", {
            kind: "review",
            status: "running",
            origin: origin("elsewhere"),
          }),
        ]),
      ).toEqual({ live: ["review"] });
    });

    test("gives the second review or audit of an item its own row", () => {
      const audit = (id: string) =>
        item(id, {
          status: "reported",
          turn: "report",
          origin: origin("work"),
        });

      expect(
        read([
          item("work", { status: "in_review" }),
          audit("first"),
          audit("second"),
        ]),
      ).toEqual({ turn: ["work<first>", "second"] });
    });

    test("lets the review or the audit that needs the person speak before the other one", () => {
      expect(
        read([
          item("review", {
            kind: "review",
            status: "running",
            origin: origin("work", "done"),
          }),
          item("audit", {
            kind: "investigation",
            status: "reported",
            turn: "report",
            origin: origin("work", "done"),
          }),
        ]),
      ).toEqual({ turn: ["work<audit>"], live: ["review"] });
    });

    test("does not hide the CI that failed after the merge behind the result of a review", () => {
      expect(
        read([
          item("work", { status: "merge_checking", turn: "post_merge" }),
          item("review", {
            kind: "review",
            status: "reported",
            turn: "report",
            origin: origin("work", "merge_checking"),
          }),
        ]),
      ).toEqual({ turn: ["review", "work"] });
    });

    test.each([
      ["held", { status: "on_hold" }],
      ["paused by the person", pausedRun("user")],
    ] as const)(
      "does not hide a review that is %s behind its item",
      (_, stopped) => {
        expect(
          read([
            item("work", { status: "in_review", turn: "pull_request" }),
            item("review", {
              kind: "review",
              origin: origin("work"),
              ...stopped,
            }),
          ]),
        ).toEqual({ turn: ["work"], held: ["review"] });
      },
    );

    test("does not hide an item that the person stopped behind the result of its review", () => {
      expect(
        read([
          item("work", pausedRun("user")),
          item("review", {
            kind: "review",
            status: "reported",
            turn: "report",
            origin: origin("work", "paused"),
          }),
        ]),
      ).toEqual({ turn: ["review"], held: ["work"] });
    });

    test.each(["in_review", "done"] as const)(
      "gives a review that starts only after a fix its own row (its item is %s)",
      (status) => {
        const work = item("work", { status, turn: "pull_request" });
        const { todo } = read([
          ...(status === "done" ? [] : [work]),
          item("review", {
            kind: "review",
            startBlocker: "no_repository",
            origin: origin("work", status),
          }),
        ]);

        expect(todo).toEqual(["review"]);
      },
    );

    test("keeps a review that waits for the CI in the row of its item", () => {
      expect(
        read([
          item("work", { status: "in_review" }),
          item("review", {
            kind: "review",
            startBlocker: "ci_running",
            origin: origin("work"),
          }),
        ]),
      ).toEqual({ live: ["work"] });
    });

    test("tells that the Issue of the item changed when its review takes over the turn", () => {
      const { sections } = workListOf(
        [
          item("work", {
            status: "in_review",
            turn: "pull_request",
            issueChanged: true,
          }),
          item("review", {
            kind: "review",
            status: "reported",
            turn: "report",
            origin: origin("work"),
          }),
        ],
        NOW,
      );

      expect(sections[0]?.rows[0]).toMatchObject({
        work: { id: "work" },
        item: { id: "review" },
        issueChanged: true,
      });
    });

    test("brings back a finished item when its audit needs the person", () => {
      expect(
        read([
          item("audit", {
            status: "reported",
            turn: "report",
            origin: origin("work", "done"),
          }),
        ]),
      ).toEqual({ turn: ["work<audit>"] });
    });

    test("tells the number, the title and the product of the finished item", () => {
      const { sections } = workListOf(
        [
          item("audit", {
            status: "reported",
            turn: "report",
            origin: origin("work", "done"),
          }),
        ],
        NOW,
      );

      expect(sections[0]?.rows[0]?.work).toEqual({
        id: "work",
        number: 1,
        title: "Title of work",
        productId: "product-a",
      });
    });

    test.each([
      ["runs", "running"],
      ["is queued", "todo"],
    ] as const)(
      "keeps a finished item whose audit %s out of the sections",
      (_, status) => {
        expect(
          read([item("audit", { status, origin: origin("work", "done") })]),
        ).toEqual({ auditing: ["work<audit>"] });
      },
    );

    test("keeps a finished item whose audit is on hold with the held ones", () => {
      expect(
        read([
          item("audit", {
            status: "on_hold",
            origin: origin("work", "done"),
          }),
        ]),
      ).toEqual({ held: ["work<audit>"] });
    });
  });

  describe("sub-items", () => {
    const child = (id: string, overrides: Partial<Item> = {}) =>
      item(id, { parent: link("parent"), ...overrides });

    test("nests the running sub-items under their parent", () => {
      expect(
        read([
          item("parent", split(1, 3)),
          child("running", { status: "running" }),
          child("queued"),
        ]),
      ).toEqual({ live: ["parent[running]"] });
    });

    test("shows a sub-item that needs the person on its own, with its parent, and leaves the parent where it is", () => {
      expect(
        read([
          item("parent", split(0, 2)),
          child("turn", { status: "in_review", turn: "pull_request" }),
          child("queued"),
        ]),
      ).toEqual({ turn: ["turn of parent"], live: ["parent"] });
    });

    test("shows the next sub-item when nothing moves and nobody is asked", () => {
      expect(
        read([
          item("parent", split(1, 3)),
          child("held", { status: "on_hold" }),
          child("next"),
          child("after"),
        ]),
      ).toEqual({ live: ["parent[next]"] });
    });

    test("puts a parent with the held ones when every sub-item that is left is held", () => {
      expect(
        read([
          item("parent", split(1, 2)),
          child("held", { status: "on_hold" }),
        ]),
      ).toEqual({ held: ["parent[held]"] });
    });

    test("keeps a parent in progress while its last sub-item has just finished", () => {
      expect(read([item("parent", split(2, 2))])).toEqual({
        live: ["parent"],
      });
    });

    test("asks the person about a parent that misses a canceled or a trashed sub-item", () => {
      expect(
        read([
          item("parent", {
            ...split(1, 3),
            childrenProgress: {
              done: 1,
              total: 3,
              stalled: true,
              trashed: false,
            },
          }),
          child("running", { status: "running" }),
        ]),
      ).toEqual({ turn: ["parent[running]"] });
    });

    test("does not ask about the parent when only a failed sub-item stops it", () => {
      expect(
        read([
          item("parent", {
            ...split(1, 2),
            childrenProgress: {
              done: 1,
              total: 2,
              stalled: true,
              trashed: false,
            },
          }),
          child("failed", { status: "failed", turn: "failure" }),
        ]),
      ).toEqual({ turn: ["failed of parent"], live: ["parent"] });
    });

    test("gives a sub-item that moved to another product its own row, and still counts it for the parent", () => {
      expect(
        read([
          item("parent", split(0, 2)),
          item("moved", { productId: "p-2", parent: link("parent") }),
          item("held", { status: "on_hold", parent: link("parent") }),
        ]),
      ).toEqual({ live: ["parent[held]"], todo: ["moved of parent"] });
    });

    test("shows the review that needs the person in the row of the sub-item", () => {
      expect(
        read([
          item("parent", split(0, 1)),
          child("work", { status: "in_review" }),
          item("review", {
            kind: "review",
            status: "failed",
            turn: "failure",
            origin: origin("work", "in_review", link("parent")),
          }),
        ]),
      ).toEqual({ turn: ["work<review> of parent"], live: ["parent"] });
    });

    test("names the parent of a finished sub-item whose audit needs the person", () => {
      expect(
        read([
          item("audit", {
            status: "reported",
            turn: "report",
            origin: origin("work", "done", link("parent", "done")),
          }),
        ]),
      ).toEqual({ turn: ["work<audit> of parent"] });
    });

    test("gives a sub-item of a canceled parent its own row", () => {
      expect(
        read([
          item("running", {
            status: "running",
            parent: link("parent", "canceled"),
          }),
        ]),
      ).toEqual({ live: ["running of parent"] });
    });
  });

  test("gives every item its own row when the list is flat", () => {
    expect(
      read(
        [
          item("parent", split(0, 1)),
          item("work", { status: "in_review", parent: link("parent") }),
          item("review", {
            kind: "review",
            status: "running",
            origin: origin("work", "in_review", link("parent")),
          }),
        ],
        { flat: true },
      ),
    ).toEqual({ live: ["parent", "work of parent", "review"] });
  });

  test("puts a parent in the same section when the list is flat", () => {
    const missing = item("missing", split(0, 1));
    const asked = [
      item("parent", split(0, 1)),
      item("failed", {
        status: "failed",
        turn: "failure",
        parent: link("parent"),
      }),
    ];

    expect(read([missing, ...asked], { flat: true })).toEqual({
      turn: ["failed of parent", "missing"],
      live: ["parent"],
    });
  });
});

describe("workSectionNote", () => {
  const OFF = { autoRun: false, updatePending: null };
  const ON = { autoRun: true, updatePending: null };

  test("says beside the queue that nothing starts while auto-run is off", () => {
    expect(workSectionNote(["todo"], "todo", [item("queued")], OFF)).toBe(
      "自動進行が無効のため着手されません",
    );
  });

  test("says it beside the work in progress when only its reviews and sub-items are queued", () => {
    const items = [
      item("work", { status: "in_review" }),
      item("review", { origin: origin("work") }),
    ];

    expect(workSectionNote(["live"], "live", items, OFF)).toBe(
      "自動進行が無効のため着手されません",
    );
  });

  test("says it only once", () => {
    const items = [item("queued"), item("running", { status: "running" })];

    expect(
      workSectionNote(["live", "todo"], "live", items, OFF),
    ).toBeUndefined();
  });

  test.each([
    ["auto-run is on", ON],
    ["the factory cannot be read", undefined],
  ])("says nothing when %s", (_, factory) => {
    expect(
      workSectionNote(["todo"], "todo", [item("queued")], factory),
    ).toBeUndefined();
  });

  test("says nothing beside the other sections", () => {
    expect(
      workSectionNote(["turn", "todo"], "turn", [item("queued")], OFF),
    ).toBeUndefined();
  });
});

test("names the sections", () => {
  expect(WORK_SECTION_LABELS).toEqual({
    turn: "要対応",
    live: "進行中",
    todo: "着手待ち",
    held: "止めているもの",
  });
});
