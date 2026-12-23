import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/shared/api-types";
import {
  abnormalSectionNote,
  groupWorkItems,
  isFinished,
  SECTION_LABELS,
  sectionFactory,
  sectionNote,
  sectionOf,
} from "@/shared/work-item-sections";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const SOON = "2026-12-22T01:00:00.000Z";
const LATER = "2026-12-24T08:00:00.000Z";

const PENDING =
  "新しい版（v0.69.0）を入れるため、動いている作業が終わるまで着手を控えています";

const AVAILABLE = {
  kind: "available",
  tag: "v0.69.0",
  blocker: null,
  automatic: true,
} as const;

function item(id: string, status: WorkItemStatus) {
  return { id, status };
}

describe("SECTION_LABELS", () => {
  test("names the section of the items that wait for input", () => {
    expect(SECTION_LABELS.awaiting_input).toBe("入力待ち");
  });

  test("names the section of the items that wait for their start time", () => {
    expect(SECTION_LABELS.scheduled).toBe("予約");
  });

  test("names the section of the items that wait for a review or a fix", () => {
    expect(SECTION_LABELS.review_waiting).toBe("レビュー・修正待ち");
  });
});

describe("groupWorkItems", () => {
  test("orders the sections by when a person needs to act", () => {
    const items = [
      item("on-hold", "on_hold"),
      item("todo", "todo"),
      item("running", "running"),
      item("paused", "paused"),
      item("in-review", "in_review"),
      item("reported", "reported"),
      item("failed", "failed"),
      item("awaiting-input", "awaiting_input"),
    ];

    const sections = groupWorkItems(items, NOW);

    expect(sections.map((section) => section.id)).toEqual([
      "awaiting_input",
      "failed",
      "in_review",
      "paused",
      "running",
      "todo",
      "on_hold",
    ]);
  });

  test("puts a pull request that waits and a result that waits in one section", () => {
    const items = [
      item("result", "reported"),
      item("pr", "in_review"),
      item("failed", "failed"),
    ];

    const sections = groupWorkItems(items, NOW);

    expect(sections.map((section) => section.id)).toEqual([
      "failed",
      "in_review",
    ]);
  });

  test("keeps the list order between a pull request and a result in the section that they share", () => {
    const items = [
      item("result-1", "reported"),
      item("pr-1", "in_review"),
      item("result-2", "reported"),
    ];

    const sections = groupWorkItems(items, NOW);

    expect(sections[0]?.items.map(({ id }) => id)).toEqual([
      "result-1",
      "pr-1",
      "result-2",
    ]);
  });

  test("leaves out sections without items", () => {
    const items = [item("a", "todo"), item("b", "failed")];

    const sections = groupWorkItems(items, NOW);

    expect(sections.map((section) => section.id)).toEqual(["failed", "todo"]);
  });

  test("returns no sections for no items", () => {
    expect(groupWorkItems([], NOW)).toEqual([]);
  });

  test("keeps the list order inside a section", () => {
    const items = [
      item("c", "todo"),
      item("x", "running"),
      item("a", "todo"),
      item("b", "todo"),
    ];

    const sections = groupWorkItems(items, NOW);

    expect(sections[1]?.items.map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });

  test.each(["done", "canceled"] as const)(
    "leaves a finished item out of every section (%s)",
    (status) => {
      const items = [item("a", status), item("b", "todo")];

      const sections = groupWorkItems(items, NOW);

      expect(sections).toEqual([{ id: "todo", items: [item("b", "todo")] }]);
    },
  );
});

describe("groupWorkItems for items that wait for their start time", () => {
  const starting = (id: string, startAfter: string | null) => ({
    ...item(id, "todo"),
    startAfter,
  });

  test("puts them below the queued items, the earliest first", () => {
    const later = starting("later", LATER);
    const queued = starting("queued", null);
    const soon = starting("soon", SOON);

    expect(groupWorkItems([later, queued, soon], NOW)).toEqual([
      { id: "todo", items: [queued] },
      { id: "scheduled", items: [soon, later] },
    ]);
  });

  test("keeps the list order between items with the same start time", () => {
    const items = [starting("b", SOON), starting("a", SOON)];

    expect(groupWorkItems(items, NOW)).toEqual([{ id: "scheduled", items }]);
  });

  test("returns an item to its place in the queue at its start time", () => {
    const items = [
      starting("first", null),
      starting("soon", SOON),
      starting("last", null),
    ];

    expect(groupWorkItems(items, Date.parse(SOON))).toEqual([
      { id: "todo", items },
    ]);
  });

  test("keeps an item on hold in the section of the items on hold", () => {
    const held = { ...item("held", "on_hold"), startAfter: LATER };

    expect(groupWorkItems([held], NOW)).toEqual([
      { id: "on_hold", items: [held] },
    ]);
  });
});

describe("groupWorkItems for the items that wait for a review or a fix", () => {
  test("puts a waiting review in its own section, not in the section of the reported items", () => {
    const waiting = {
      ...item("waiting", "reported"),
      findingFixWait: "fix_running" as const,
    };
    const settled = { ...item("settled", "reported"), findingFixWait: null };

    const sections = groupWorkItems([waiting, settled], NOW);

    expect(sections).toEqual([
      { id: "in_review", items: [settled] },
      { id: "review_waiting", items: [waiting] },
    ]);
  });

  test("keeps only the items whose status is running in the running section", () => {
    const review = {
      ...item("review", "reported"),
      findingFixWait: "fix_running" as const,
    };
    const pullRequest = {
      ...item("pr", "in_review"),
      reviewResultWait: { stage: "reviewing", reviewNumber: 125 } as const,
    };
    const running = item("running", "running");

    const sections = groupWorkItems([review, running, pullRequest], NOW);

    expect(sections).toEqual([
      { id: "running", items: [running] },
      { id: "review_waiting", items: [review, pullRequest] },
    ]);
  });

  test("puts the section right below the running one, above the other waits", () => {
    const items = [
      { ...item("scheduled", "todo"), startAfter: LATER },
      item("todo", "todo"),
      item("children", "awaiting_children"),
      item("merged", "merge_checking"),
      {
        ...item("review", "reported"),
        findingFixWait: "rereview_pending" as const,
      },
      item("running", "running"),
    ];

    expect(groupWorkItems(items, NOW).map((section) => section.id)).toEqual([
      "running",
      "review_waiting",
      "merge_checking",
      "awaiting_children",
      "todo",
      "scheduled",
    ]);
  });
});

describe("sectionOf", () => {
  test("puts a reported item that waits for nothing in the section to review", () => {
    expect(sectionOf({ status: "reported", findingFixWait: null })).toBe(
      "in_review",
    );
  });

  test("puts an item that has no such field in the section of its status", () => {
    expect(sectionOf({ status: "reported" })).toBe("in_review");
  });

  test("puts a reported review that waits for the fix in the section of the waits", () => {
    expect(
      sectionOf({ status: "reported", findingFixWait: "fix_queued" }),
    ).toBe("review_waiting");
  });

  test("puts a pull request that waits for its review in the section of the waits", () => {
    expect(
      sectionOf({
        status: "in_review",
        reviewResultWait: { stage: "reviewing", reviewNumber: 125 },
      }),
    ).toBe("review_waiting");
  });

  test("puts a pull request that waits for nothing in the section to review", () => {
    expect(sectionOf({ status: "in_review", reviewResultWait: null })).toBe(
      "in_review",
    );
  });

  test("ignores the wait of an item that is not reported", () => {
    expect(sectionOf({ status: "todo", findingFixWait: "fix_queued" })).toBe(
      "todo",
    );
  });

  test.each(["done", "canceled"] as const)(
    "gives no section to a finished item (%s)",
    (status) => {
      expect(sectionOf({ status })).toBeUndefined();
    },
  );
});

describe("isFinished", () => {
  test.each([
    ["done", true],
    ["canceled", true],
    ["todo", false],
    ["running", false],
    ["paused", false],
    ["awaiting_input", false],
    ["in_review", false],
    ["reported", false],
    ["failed", false],
  ] as const)("tells a finished status (%s)", (status, expected) => {
    expect(isFinished(status)).toBe(expected);
  });
});

describe("sectionNote", () => {
  const ON = { autoRun: true, updatePending: null } as const;
  const OFF = { autoRun: false, updatePending: null } as const;

  test("says the waiting items start from the top while auto-run is on", () => {
    expect(sectionNote("todo", ON)).toBe("上から順に着手します");
  });

  test("says nothing will start while auto-run is off", () => {
    expect(sectionNote("todo", OFF)).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("says the waiting items wait for an automatic update", () => {
    expect(sectionNote("todo", { ...ON, updatePending: PENDING })).toBe(
      PENDING,
    );
  });

  test("prefers auto-run being off to the automatic update", () => {
    expect(sectionNote("todo", { ...OFF, updatePending: PENDING })).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("keeps the note of the held items while waiting for an update", () => {
    expect(sectionNote("on_hold", { ...ON, updatePending: PENDING })).toBe(
      "着手されません",
    );
  });

  test("keeps the usual waiting note while the factory state is unknown", () => {
    expect(sectionNote("todo", undefined)).toBe("上から順に着手します");
  });

  test.each([ON, OFF, undefined] as const)(
    "says held items never start whatever the factory is doing (%j)",
    (factory) => {
      expect(sectionNote("on_hold", factory)).toBe("着手されません");
    },
  );

  test("adds no note to a section without one", () => {
    expect(sectionNote("failed", OFF)).toBeUndefined();
  });
});

describe("abnormalSectionNote", () => {
  const ON = { autoRun: true, updatePending: null } as const;
  const OFF = { autoRun: false, updatePending: null } as const;

  test("says nothing will start while auto-run is off", () => {
    expect(abnormalSectionNote("todo", OFF)).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("says that the start time does not start anything while auto-run is off", () => {
    expect(abnormalSectionNote("scheduled", OFF)).toBe(
      "自動進行が切れているため日時が来ても着手されません",
    );
    expect(abnormalSectionNote("scheduled", ON)).toBeUndefined();
  });

  test("says nothing about the waiting items while auto-run is on", () => {
    expect(abnormalSectionNote("todo", ON)).toBeUndefined();
  });

  test("leaves the automatic update to the notice of the factory", () => {
    expect(
      abnormalSectionNote("todo", { ...ON, updatePending: PENDING }),
    ).toBeUndefined();
  });

  test("says nothing while the factory state is unknown", () => {
    expect(abnormalSectionNote("todo", undefined)).toBeUndefined();
  });

  test.each(["failed", "in_review", "paused", "running", "on_hold"] as const)(
    "says nothing about %s even while auto-run is off",
    (id) => {
      expect(abnormalSectionNote(id, OFF)).toBeUndefined();
    },
  );
});

describe("sectionFactory", () => {
  test("takes the auto-run switch", () => {
    expect(
      sectionFactory({
        settings: { autoRun: true },
        idleReason: "busy",
        update: AVAILABLE,
      }),
    ).toEqual({ autoRun: true, updatePending: null });
  });

  test("takes the text while waiting for an automatic update", () => {
    expect(
      sectionFactory({
        settings: { autoRun: true },
        idleReason: "update_pending",
        update: AVAILABLE,
      }),
    ).toEqual({ autoRun: true, updatePending: PENDING });
  });

  test.each([null, undefined])(
    "is unknown without the factory state (%j)",
    (factory) => {
      expect(sectionFactory(factory)).toBeUndefined();
    },
  );
});
