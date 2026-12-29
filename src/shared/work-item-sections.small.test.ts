import { describe, expect, test } from "bun:test";

import {
  autoRunOffNoteOf,
  isFinished,
  sectionFactory,
  sectionOf,
  todoNoteOf,
} from "@/shared/work-item-sections";

const PENDING =
  "新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています";

const AVAILABLE = {
  kind: "available",
  tag: "v0.69.0",
  blocker: null,
  automatic: true,
} as const;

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
    ).toBe("waiting");
  });

  test("puts a pull request that waits for its review in the section of the waits", () => {
    expect(
      sectionOf({
        status: "in_review",
        factoryWait: { reason: "reviewing", reviewNumber: 125 },
      }),
    ).toBe("waiting");
  });

  test("puts a pull request that waits for nothing in the section to review", () => {
    expect(sectionOf({ status: "in_review", factoryWait: null })).toBe(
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

describe("todoNoteOf", () => {
  const ON = { autoRun: true, updatePending: null } as const;
  const OFF = { autoRun: false, updatePending: null } as const;

  test("says the waiting items start from the top while auto-run is on", () => {
    expect(todoNoteOf(ON)).toBe("上から順に着手します");
  });

  test("says nothing will start while auto-run is off", () => {
    expect(todoNoteOf(OFF)).toBe("自動進行が切れているため着手されません");
  });

  test("says the waiting items wait for an automatic update", () => {
    expect(todoNoteOf({ ...ON, updatePending: PENDING })).toBe(PENDING);
  });

  test("prefers auto-run being off to the automatic update", () => {
    expect(todoNoteOf({ ...OFF, updatePending: PENDING })).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("keeps the usual waiting note while the factory state is unknown", () => {
    expect(todoNoteOf(undefined)).toBe("上から順に着手します");
  });
});

describe("autoRunOffNoteOf", () => {
  const ON = { autoRun: true, updatePending: null } as const;
  const OFF = { autoRun: false, updatePending: null } as const;

  test("says nothing will start while auto-run is off", () => {
    expect(autoRunOffNoteOf(OFF)).toBe(
      "自動進行が切れているため着手されません",
    );
  });

  test("says nothing about the waiting items while auto-run is on", () => {
    expect(autoRunOffNoteOf(ON)).toBeUndefined();
  });

  test("leaves the automatic update to the notice of the factory", () => {
    expect(autoRunOffNoteOf({ ...ON, updatePending: PENDING })).toBeUndefined();
  });

  test("says nothing while the factory state is unknown", () => {
    expect(autoRunOffNoteOf(undefined)).toBeUndefined();
  });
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
