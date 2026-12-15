import { describe, expect, test } from "bun:test";

import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  documentToggleHandler,
  locksPattern,
  patternChoiceOf,
  patternOfKind,
  shownPatternOf,
  showsPatternField,
} from "@/client/features/work-items/lib/work-item-pattern";
import {
  locksPattern as serverLocksPattern,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";
import type { FlowPattern } from "@/shared/flow-pattern";
import type { GateDocument } from "@/shared/gate-document-text";

describe("showsPatternField", () => {
  test.each<[WorkItemKind, boolean]>([
    ["feature", true],
    ["bug", true],
    ["chore", true],
    ["setup", false],
    ["investigation", false],
    ["review", false],
  ])("tells whether the kind %s has a field for the pattern", (kind, shown) => {
    expect(showsPatternField(kind)).toBe(shown);
  });
});

describe("locksPattern", () => {
  // 進行中か一時停止から中止した項目だけが、続きのある中止になる。ほかの状態では、起きない組である。
  const CASES: [WorkItemStatus, boolean][] = [
    ...WORK_ITEM_STATUSES.map((status): [WorkItemStatus, boolean] => [
      status,
      false,
    ]),
    ["canceled", true],
  ];

  test.each(CASES)(
    "answers like the server for the %s status (canceled mid-run: %p)",
    (status, canceledMidRun) => {
      expect(locksPattern(status, canceledMidRun)).toBe(
        serverLocksPattern({ status, canceledMidRun }),
      );
    },
  );
});

describe("shownPatternOf", () => {
  test("shows the default pattern of the kind when none is chosen", () => {
    expect(shownPatternOf("feature", null)).toBe("implementation");
  });

  test("shows the pattern that was chosen", () => {
    expect(shownPatternOf("feature", "design_first")).toBe("design_first");
  });
});

describe("patternChoiceOf", () => {
  test("keeps no choice when the default pattern is picked", () => {
    expect(patternChoiceOf("feature", "implementation")).toBeNull();
  });

  test("keeps the pattern that is not the default", () => {
    expect(patternChoiceOf("feature", "design_first")).toBe("design_first");
  });
});

describe("patternOfKind", () => {
  test("keeps the choice for a kind that can choose", () => {
    expect(patternOfKind("bug", "design_first")).toBe("design_first");
  });

  test("drops the choice for a kind that cannot choose", () => {
    expect(patternOfKind("setup", "design_first")).toBeNull();
  });
});

describe("documentToggleHandler", () => {
  const pickedBy = (
    kind: WorkItemKind,
    shown: FlowPattern,
    document: GateDocument,
    checked: boolean | "indeterminate",
  ): readonly FlowPattern[] => {
    const picked: FlowPattern[] = [];
    documentToggleHandler(kind, shown, document, (pattern) =>
      picked.push(pattern),
    )(checked);
    return picked;
  };

  test("picks the pattern of the requirements when the box of the requirements is checked first", () => {
    expect(pickedBy("feature", "implementation", "requirements", true)).toEqual(
      ["requirements_first"],
    );
  });

  test("picks the pattern of both when the box of the design is checked next", () => {
    expect(pickedBy("feature", "requirements_first", "design", true)).toEqual([
      "requirements_design_first",
    ]);
  });

  test("picks the pattern of the design alone when the box of the requirements is cleared", () => {
    expect(
      pickedBy("feature", "requirements_design_first", "requirements", false),
    ).toEqual(["design_first"]);
  });

  test("picks the default pattern when the last box is cleared", () => {
    expect(pickedBy("feature", "design_first", "design", false)).toEqual([
      "implementation",
    ]);
  });

  test("does not treat an indeterminate box as checked", () => {
    expect(
      pickedBy("feature", "implementation", "design", "indeterminate"),
    ).toEqual(["implementation"]);
  });

  test("picks nothing when the kind has no pattern for the combination", () => {
    expect(pickedBy("setup", "setup", "design", true)).toEqual([]);
  });
});
