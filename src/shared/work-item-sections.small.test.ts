import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/shared/api-types";
import {
  abnormalSectionNote,
  groupWorkItems,
  isFinished,
  listedStatusOf,
  sectionFactory,
  sectionNote,
} from "@/shared/work-item-sections";

function item(id: string, status: WorkItemStatus) {
  return { id, status };
}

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

    const sections = groupWorkItems(items);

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

    const sections = groupWorkItems(items);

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

    const sections = groupWorkItems(items);

    expect(sections[0]?.items.map(({ id }) => id)).toEqual([
      "result-1",
      "pr-1",
      "result-2",
    ]);
  });

  test("leaves out sections without items", () => {
    const items = [item("a", "todo"), item("b", "failed")];

    const sections = groupWorkItems(items);

    expect(sections.map((section) => section.id)).toEqual(["failed", "todo"]);
  });

  test("returns no sections for no items", () => {
    expect(groupWorkItems([])).toEqual([]);
  });

  test("keeps the list order inside a section", () => {
    const items = [
      item("c", "todo"),
      item("x", "running"),
      item("a", "todo"),
      item("b", "todo"),
    ];

    const sections = groupWorkItems(items);

    expect(sections[1]?.items.map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });

  test.each(["done", "canceled"] as const)(
    "leaves a finished item out of every section (%s)",
    (status) => {
      const items = [item("a", status), item("b", "todo")];

      const sections = groupWorkItems(items);

      expect(sections).toEqual([{ id: "todo", items: [item("b", "todo")] }]);
    },
  );
});

describe("groupWorkItems for a review that waits for the fix of its findings", () => {
  test("puts the review in the running section, not in the section of the reported items", () => {
    const waiting = {
      ...item("waiting", "reported"),
      findingFixWait: "fix_running" as const,
    };
    const settled = { ...item("settled", "reported"), findingFixWait: null };

    const sections = groupWorkItems([waiting, settled]);

    expect(sections).toEqual([
      { id: "in_review", items: [settled] },
      { id: "running", items: [waiting] },
    ]);
  });
});

describe("listedStatusOf", () => {
  test("keeps the status of a reported item that waits for nothing", () => {
    expect(listedStatusOf({ status: "reported", findingFixWait: null })).toBe(
      "reported",
    );
  });

  test("keeps the status of an item that has no such field", () => {
    expect(listedStatusOf({ status: "reported" })).toBe("reported");
  });

  test("puts a reported review that waits for the fix among the running items", () => {
    expect(
      listedStatusOf({ status: "reported", findingFixWait: "fix_queued" }),
    ).toBe("running");
  });

  test("keeps the status of an item that is not reported", () => {
    expect(
      listedStatusOf({ status: "todo", findingFixWait: "fix_queued" }),
    ).toBe("todo");
  });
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
  const ON = { autoRun: true } as const;
  const OFF = { autoRun: false } as const;

  test("says the waiting items start from the top while auto-run is on", () => {
    expect(sectionNote("todo", ON)).toBe("上から順に着手します");
  });

  test("says nothing will start while auto-run is off", () => {
    expect(sectionNote("todo", OFF)).toBe(
      "自動進行が切れているため着手されません",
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
  test("says nothing will start while auto-run is off", () => {
    expect(abnormalSectionNote("todo", { autoRun: false })).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("says nothing about the waiting items while auto-run is on", () => {
    expect(abnormalSectionNote("todo", { autoRun: true })).toBeUndefined();
  });

  test("says nothing while the factory state is unknown", () => {
    expect(abnormalSectionNote("todo", undefined)).toBeUndefined();
  });

  test.each(["failed", "in_review", "paused", "running", "on_hold"] as const)(
    "says nothing about %s even while auto-run is off",
    (id) => {
      expect(abnormalSectionNote(id, { autoRun: false })).toBeUndefined();
    },
  );
});

describe("sectionFactory", () => {
  test("takes the auto-run switch", () => {
    expect(sectionFactory({ settings: { autoRun: true } })).toEqual({
      autoRun: true,
    });
  });

  test.each([null, undefined])(
    "is unknown without the factory state (%j)",
    (factory) => {
      expect(sectionFactory(factory)).toBeUndefined();
    },
  );
});
