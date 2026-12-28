import { describe, expect, test } from "bun:test";

import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  documentToggleHandler,
  factoryChoiceNote,
  factoryChoicePending,
  factoryChoiceToggleHandler,
  factoryChoosesPattern,
  locksPattern,
  patternChoiceOf,
  patternOfKind,
  ROUTED_SOURCES,
  routesPattern,
  shownPatternOf,
  showsFactoryChoice,
  showsPatternField,
} from "@/client/features/work-items/lib/work-item-pattern";
import {
  locksPattern as serverLocksPattern,
  ROUTED_SOURCES as SERVER_ROUTED_SOURCES,
  routesPattern as serverRoutesPattern,
  WORK_ITEM_KINDS,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";
import type { WorkItemSource } from "@/shared/api-types";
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
  // 進行中か一時停止から中止したタスクだけが、続きのある中止になる。ほかの状態では、起きない組である。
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

describe("routesPattern", () => {
  test("routes the same sources as the server", () => {
    expect([...ROUTED_SOURCES]).toEqual([...SERVER_ROUTED_SOURCES]);
  });

  const CASES = WORK_ITEM_SOURCES.flatMap((source) =>
    WORK_ITEM_KINDS.flatMap(
      (kind): [WorkItemSource, WorkItemKind, boolean][] => [
        [source, kind, false],
        [source, kind, true],
      ],
    ),
  );

  test.each(CASES)(
    "answers like the server for the source %s and the kind %s (split child: %p)",
    (source, kind, splitChild) => {
      expect(routesPattern({ source, kind, splitChild })).toBe(
        serverRoutesPattern({ source, kind, splitChild }),
      );
    },
  );
});

describe("showsFactoryChoice", () => {
  const ISSUE = {
    source: "github_issue",
    splitChild: false,
    kind: "feature",
    status: "todo",
    canceledMidRun: false,
  } as const;

  test("shows the choice for a waiting item from an Issue", () => {
    expect(showsFactoryChoice(ISSUE)).toBe(true);
  });

  test.each<WorkItemSource>(["ui", "mcp", "cli"])(
    "shows the choice for a waiting item from %s",
    (source) => {
      expect(showsFactoryChoice({ ...ISSUE, source })).toBe(true);
    },
  );

  test("hides the choice for a child that was split from a design", () => {
    expect(
      showsFactoryChoice({ ...ISSUE, source: "ui", splitChild: true }),
    ).toBe(false);
  });

  test("hides the choice for a kind that cannot choose a pattern", () => {
    expect(showsFactoryChoice({ ...ISSUE, kind: "investigation" })).toBe(false);
  });

  test("hides the choice once a run has started", () => {
    expect(showsFactoryChoice({ ...ISSUE, status: "running" })).toBe(false);
  });

  test("hides the choice for an item canceled in the middle of a run", () => {
    expect(
      showsFactoryChoice({
        ...ISSUE,
        status: "canceled",
        canceledMidRun: true,
      }),
    ).toBe(false);
  });
});

describe("factoryChoosesPattern", () => {
  const ISSUE = {
    source: "github_issue",
    splitChild: false,
    kind: "feature",
    status: "todo",
    canceledMidRun: false,
    patternChosenBy: null,
    patternJudgementPending: true,
  } as const;

  test("is true for an item that waits for the judgement of the factory", () => {
    expect(factoryChoosesPattern(ISSUE)).toBe(true);
  });

  test("is false for an item that nobody chose for and that does not wait for a judgement", () => {
    expect(
      factoryChoosesPattern({ ...ISSUE, patternJudgementPending: false }),
    ).toBe(false);
  });

  test("is true for an item that the factory chose for", () => {
    expect(
      factoryChoosesPattern({
        ...ISSUE,
        patternChosenBy: "factory",
        patternJudgementPending: false,
      }),
    ).toBe(true);
  });

  test("is false for an item that a human chose for", () => {
    expect(
      factoryChoosesPattern({
        ...ISSUE,
        patternChosenBy: "human",
        patternJudgementPending: false,
      }),
    ).toBe(false);
  });

  test("is false for an item that the choice is not shown for", () => {
    expect(factoryChoosesPattern({ ...ISSUE, splitChild: true })).toBe(false);
  });
});

describe("factoryChoiceToggleHandler", () => {
  const passed = (checked: boolean | "indeterminate"): readonly boolean[] => {
    const received: boolean[] = [];
    factoryChoiceToggleHandler((next) => received.push(next))(checked);
    return received;
  };

  test("passes true when the box is checked", () => {
    expect(passed(true)).toEqual([true]);
  });

  test("passes false when the box is cleared", () => {
    expect(passed(false)).toEqual([false]);
  });

  test("does not treat an indeterminate box as checked", () => {
    expect(passed("indeterminate")).toEqual([false]);
  });
});

describe("factoryChoicePending", () => {
  test("is true while the box is on and nobody has chosen", () => {
    expect(factoryChoicePending(true, null)).toBe(true);
  });

  test("is false once the factory has chosen", () => {
    expect(factoryChoicePending(true, "factory")).toBe(false);
  });

  test("is false while the box is off", () => {
    expect(factoryChoicePending(false, null)).toBe(false);
  });

  test("is false while the box is off for the item that a human chose", () => {
    expect(factoryChoicePending(false, "human")).toBe(false);
  });

  test("is true when the box is turned on for the item that a human chose", () => {
    expect(factoryChoicePending(true, "human")).toBe(true);
  });
});

describe("factoryChoiceNote", () => {
  const CHOSEN = {
    kind: "feature",
    pattern: "requirements_first",
    patternChosenBy: "factory",
    patternReason: "完了の条件が書かれていません",
  } as const;

  test("says the factory chose the pattern, with the reason", () => {
    expect(factoryChoiceNote(CHOSEN)).toBe(
      "ファクトリーが選びました: 完了の条件が書かれていません",
    );
  });

  test("says only that the factory chose it when there is no reason", () => {
    expect(factoryChoiceNote({ ...CHOSEN, patternReason: null })).toBe(
      "ファクトリーが選びました",
    );
  });

  test("treats a reason of blanks as none", () => {
    expect(factoryChoiceNote({ ...CHOSEN, patternReason: " \n " })).toBe(
      "ファクトリーが選びました",
    );
  });

  test("keeps the reason as it is", () => {
    expect(
      factoryChoiceNote({ ...CHOSEN, patternReason: "<b>**x**</b>" }),
    ).toBe("ファクトリーが選びました: <b>**x**</b>");
  });

  test("says nothing when a human chose the pattern", () => {
    expect(
      factoryChoiceNote({ ...CHOSEN, patternChosenBy: "human" }),
    ).toBeUndefined();
  });

  test("says nothing when nobody chose the pattern", () => {
    expect(
      factoryChoiceNote({ ...CHOSEN, patternChosenBy: null }),
    ).toBeUndefined();
  });

  test("says nothing when the factory chose the default pattern", () => {
    expect(factoryChoiceNote({ ...CHOSEN, pattern: null })).toBeUndefined();
  });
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
