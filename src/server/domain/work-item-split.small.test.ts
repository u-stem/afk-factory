import { describe, expect, test } from "bun:test";

import { FLOW_PATTERN_NAMES } from "@/server/domain/flow-pattern";
import {
  flowOf,
  WORK_ITEM_KINDS,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import {
  allChildrenDone,
  checkChildSections,
  checkSplit,
  childBackground,
  childDescription,
  childrenProgressOf,
  type ChildState,
  type DesignChild,
  type DesignSplit,
  isSplittable,
  lastToArrive,
  predecessorsMerged,
  siblingBlocksOf,
  type SplitSibling,
} from "@/server/domain/work-item-split";

const SPLITTABLE = { criteriaCount: 3, splittable: true };

const child = (
  order: number,
  criteria: number[],
  dependsOn: number[] = [],
): DesignChild => ({
  title: `Child ${order}`,
  description: `Do part ${order}.`,
  criteria,
  order,
  dependsOn,
});

const split = (...children: DesignChild[]) => ({
  children,
  noSplitReason: "",
});

describe("checkSplit", () => {
  test("accepts children that share out every criterion once", () => {
    expect(
      checkSplit(split(child(1, [1, 3]), child(2, [2], [1])), SPLITTABLE),
    ).toBeUndefined();
  });

  test("accepts children listed out of their order", () => {
    expect(
      checkSplit(split(child(2, [2], [1]), child(1, [1, 3])), SPLITTABLE),
    ).toBeUndefined();
  });

  test.each([
    ["may split", SPLITTABLE],
    ["may not split", { criteriaCount: undefined, splittable: false }],
  ])(
    "accepts no children only with a reason, for an item that %s",
    (_case, context) => {
      expect([
        checkSplit({ children: [], noSplitReason: "Small" }, context),
        checkSplit(split(), context),
      ]).toEqual([undefined, "no_reason"]);
    },
  );

  test.each([
    ["an item that may not split", { criteriaCount: 3, splittable: false }],
    [
      "a pattern without criteria",
      { criteriaCount: undefined, splittable: true },
    ],
  ])("refuses children for %s", (_case, context) => {
    expect(checkSplit(split(child(1, [1, 2, 3])), context)).toBe(
      "not_splittable",
    );
  });

  test("refuses children for an item with one criterion", () => {
    expect(
      checkSplit(split(child(1, [1])), { criteriaCount: 1, splittable: true }),
    ).toBe("not_splittable");
  });

  test("refuses one child that takes every criterion", () => {
    expect(checkSplit(split(child(1, [1, 2, 3])), SPLITTABLE)).toBe(
      "single_child",
    );
  });

  test.each([
    ["title", { ...child(1, [1, 2]), title: "" }],
    ["description", { ...child(1, [1, 2]), description: "" }],
    ["list of criteria", child(1, [])],
  ])("refuses a child with an empty %s", (_field, blank) => {
    expect(checkSplit(split(blank, child(2, [3])), SPLITTABLE)).toBe(
      "blank_child",
    );
  });

  test("refuses a criterion that no child takes", () => {
    expect(checkSplit(split(child(1, [1]), child(2, [3])), SPLITTABLE)).toBe(
      "gap",
    );
  });

  test("refuses a criterion that two children take", () => {
    expect(
      checkSplit(split(child(1, [1, 2]), child(2, [2, 3])), SPLITTABLE),
    ).toBe("overlap");
  });

  test("refuses a criterion that one child takes twice", () => {
    expect(
      checkSplit(split(child(1, [1, 2, 2]), child(2, [3])), SPLITTABLE),
    ).toBe("overlap");
  });

  test.each([
    ["zero", 0],
    ["past the last criterion", 4],
    ["not a whole number", 1.5],
  ])("refuses a criterion number that is %s", (_case, number) => {
    expect(
      checkSplit(split(child(1, [1, 2]), child(2, [3, number])), SPLITTABLE),
    ).toBe("out_of_range");
  });

  test.each([
    ["starts past 1", [2, 3]],
    ["repeats a number", [1, 1]],
    ["skips a number", [1, 3]],
    ["is not a whole number", [1, 1.5]],
  ])("refuses an order that %s", (_case, [first = 0, second = 0]) => {
    expect(
      checkSplit(split(child(first, [1, 2]), child(second, [3])), SPLITTABLE),
    ).toBe("order");
  });

  test.each([
    ["itself", 2],
    ["a later child", 3],
    ["no child", 0],
    ["no whole order", 1.5],
  ])("refuses a child that depends on %s", (_case, target) => {
    expect(
      checkSplit(
        split(child(1, [1]), child(2, [2], [target]), child(3, [3])),
        SPLITTABLE,
      ),
    ).toBe("forward_dependency");
  });

  test("accepts a child that names the same earlier child twice", () => {
    expect(
      checkSplit(split(child(1, [1, 2]), child(2, [3], [1, 1])), SPLITTABLE),
    ).toBeUndefined();
  });

  test("refuses children that depend on each other in a loop", () => {
    expect(
      checkSplit(split(child(1, [1, 2], [2]), child(2, [3], [1])), SPLITTABLE),
    ).toBe("forward_dependency");
  });
});

describe("checkChildSections", () => {
  const assigning = (...sections: DesignChild["sections"][]): DesignSplit => ({
    children: sections.map((kinds, index) => ({
      title: `Child ${index + 1}`,
      description: "",
      criteria: [index + 1],
      order: index + 1,
      dependsOn: [],
      ...(kinds === undefined ? {} : { sections: kinds }),
    })),
    noSplitReason: "",
  });

  test.each<[string, DesignSplit, ReturnType<typeof checkChildSections>]>([
    [
      "the children share every section",
      assigning(["data", "test"], ["test"]),
      undefined,
    ],
    ["nothing is split", assigning(), undefined],
    [
      "a child names a section that the design does not have",
      assigning(["data", "test"], ["screen"]),
      { problem: "foreign_section", kinds: ["screen"] },
    ],
    [
      "no child has one of the sections",
      assigning(["data"], undefined),
      { problem: "unassigned_section", kinds: ["test"] },
    ],
  ])("answers when %s", (_case, given, expected) => {
    expect(checkChildSections(given, ["data", "test"])).toEqual(expected);
  });
});

describe("isSplittable", () => {
  const SPLITTABLE_KINDS = ["feature", "bug", "chore"];

  test.each(WORK_ITEM_KINDS)(
    "lets a %s item split only in the pattern with both documents",
    (kind) => {
      expect(
        FLOW_PATTERN_NAMES.filter((pattern) =>
          isSplittable(pattern, flowOf(kind), false),
        ),
      ).toEqual(
        SPLITTABLE_KINDS.includes(kind) ? ["requirements_design_first"] : [],
      );
    },
  );

  test("does not split a child again", () => {
    expect(
      isSplittable("requirements_design_first", "implementation", true),
    ).toBe(false);
  });
});

describe("childDescription", () => {
  test("carries what the child does and the criteria it takes, and nothing of the parent", () => {
    expect(
      childDescription({
        // 9番の条件はないので、書かない。
        child: { description: "Write the children.", criteria: [3, 2, 9] },
        acceptanceCriteria: ["A", "B", "C"],
      }),
    ).toBe(
      [
        "Write the children.",
        "",
        "## 受け持つ受け入れ条件",
        "",
        "- （3）C",
        "- （2）B",
        "",
      ].join("\n"),
    );
  });
});

describe("childBackground", () => {
  const first: DesignChild = {
    title: "Add the tables",
    description: "Add two tables.",
    criteria: [1],
    order: 1,
    dependsOn: [],
  };
  const second: DesignChild = { ...first, order: 2, dependsOn: [1, 1, 5] };
  const input = {
    children: [first, second],
    design: { summary: "Split the item", approach: "Do it in steps." },
    parentTitle: "Split work items",
  };

  test("carries the design, the order and the parent", () => {
    expect(childBackground({ ...input, child: second })).toBe(
      [
        "## 親の設計",
        "",
        "- この設計は、親の全体のものである",
        "- このサブタスクで実装するのは、上の受け持つ受け入れ条件の分だけである",
        "- ほかのサブタスクが受け持つ分は、実装しない",
        "- 上の説明と食い違う所は、上の説明に従う",
        "",
        "Split the item",
        "",
        "Do it in steps.",
        "",
        "## 順番",
        "",
        "- 2件のうち2番目である",
        "- 下に並べた前のサブタスクの PR がマージされてから着手する",
        "- 1番目: Add the tables",
        "- 5番目",
        "",
        "## 親",
        "",
        "- Split work items",
        "",
      ].join("\n"),
    );
  });

  test("says that a child without a predecessor waits for none", () => {
    expect(childBackground({ ...input, child: first })).toContain(
      "- ほかのサブタスクのマージを待たずに着手する",
    );
  });

  test("leaves out the parent that is gone", () => {
    expect(
      childBackground({ ...input, child: first, parentTitle: undefined }),
    ).not.toContain("## 親\n");
  });
});

describe("predecessorsMerged", () => {
  test.each([
    ["no predecessor", [], true],
    ["a predecessor in the wait for the CI", [1], true],
    ["a predecessor that is done", [2], true],
    ["a predecessor in review", [3], false],
    ["a predecessor that is purged", [9], true],
    ["a purged predecessor and one in review", [9, 3], false],
    ["a predecessor in the trash", [4], false],
  ] as const)("answers for %s", (_case, dependsOn, expected) => {
    expect(
      predecessorsMerged({ dependsOn }, [
        { order: 1, status: "merge_checking", deleted: false },
        { order: 2, status: "done", deleted: false },
        { order: 3, status: "in_review", deleted: false },
        { order: 4, status: "done", deleted: true },
      ]),
    ).toBe(expected);
  });
});

describe("siblingBlocksOf", () => {
  const child = (
    order: number,
    status: WorkItemStatus,
    dependsOn: readonly number[] = [],
    deleted = false,
  ) => ({ order, status, dependsOn, deleted });
  const blocksOf = (
    order: number,
    siblings: readonly ReturnType<typeof child>[],
  ) => {
    const own = siblings.find((one) => one.order === order);
    if (own === undefined) throw new Error(`No child ${order}`);
    const { blockedBy, blocking } = siblingBlocksOf(own, siblings);
    return {
      blockedBy: blockedBy.map((one) => [one.order, one.merged]),
      blocking: blocking.map((one) => one.order),
    };
  };

  test("names every predecessor of a child that waits, and tells which of them are merged", () => {
    expect(
      blocksOf(3, [
        child(1, "done"),
        child(2, "in_review"),
        child(3, "todo", [1, 2]),
      ]),
    ).toEqual({
      blockedBy: [
        [1, true],
        [2, false],
      ],
      blocking: [],
    });
  });

  test("names the children that wait for a child whose pull request is not merged", () => {
    expect(
      blocksOf(1, [
        child(1, "running"),
        child(2, "todo", [1]),
        child(3, "on_hold", [1]),
        child(4, "canceled", [1]),
        child(5, "todo", [1], true),
        child(6, "todo"),
      ]),
    ).toEqual({ blockedBy: [], blocking: [2, 3] });
  });

  test.each<[string, readonly ReturnType<typeof child>[]]>([
    [
      "every predecessor is merged",
      [child(1, "merge_checking"), child(2, "todo", [1])],
    ],
    ["it relies on none", [child(1, "running"), child(2, "todo")]],
    ["it is canceled", [child(1, "in_review"), child(2, "canceled", [1])]],
    [
      "it is in the trash",
      [child(1, "in_review"), child(2, "todo", [1], true)],
    ],
    ["the predecessor is purged", [child(2, "todo", [1])]],
  ])("blocks no child when %s", (_case, siblings) => {
    expect(blocksOf(2, siblings).blockedBy).toEqual([]);
  });

  test("blocks others from the trash, because it can come back", () => {
    expect(
      blocksOf(1, [child(1, "done", [], true), child(2, "todo", [1])]),
    ).toEqual({ blockedBy: [], blocking: [2] });
  });

  test("blocks nobody once its pull request is merged", () => {
    expect(
      blocksOf(1, [child(1, "merge_checking"), child(2, "todo", [1])]).blocking,
    ).toEqual([]);
  });
});

// サブタスクの状態を、ごみ箱にないサブタスクの状態にする。
const alive = (status: WorkItemStatus): ChildState => ({
  status,
  deleted: false,
});

describe("lastToArrive", () => {
  const ARRIVED: SplitSibling = {
    order: 1,
    title: "Child 1",
    status: "running",
    deleted: false,
    arrival: { baseSha: "a", headSha: "b" },
  };
  const WAITING: SplitSibling = { ...ARRIVED, arrival: null };

  test.each<[string, readonly SplitSibling[], boolean]>([
    ["has arrived", [ARRIVED, { ...ARRIVED, order: 2 }], true],
    ["is canceled", [ARRIVED, { ...WAITING, status: "canceled" }], true],
    ["is in the trash", [{ ...WAITING, deleted: true }], true],
    ["was merged without a record", [{ ...WAITING, status: "done" }], true],
    ["still runs", [ARRIVED, WAITING], false],
    ["failed before the review", [{ ...WAITING, status: "failed" }], false],
  ])("answers when the other child %s", (_case, siblings, last) => {
    expect(lastToArrive(siblings)).toBe(last);
  });

  test("has no last child without another child", () => {
    expect(lastToArrive([])).toBe(false);
  });
});

describe("childrenProgressOf", () => {
  test("counts the children that are done and tells a failed or canceled one", () => {
    expect([
      childrenProgressOf([alive("done"), alive("running")]),
      childrenProgressOf([alive("done"), alive("failed")]),
      childrenProgressOf([alive("canceled")]),
    ]).toEqual([
      { done: 1, total: 2, stalled: false, trashed: false },
      { done: 1, total: 2, stalled: true, trashed: false },
      { done: 0, total: 1, stalled: true, trashed: false },
    ]);
  });

  test("counts a child in the trash in the total but not in the done", () => {
    expect(
      childrenProgressOf([
        alive("done"),
        { status: "done", deleted: true },
        { status: "canceled", deleted: true },
      ]),
    ).toEqual({ done: 1, total: 3, stalled: false, trashed: true });
  });
});

describe("allChildrenDone", () => {
  test.each([
    [[], false],
    [[alive("done"), alive("done")], true],
    [[alive("done"), alive("canceled")], false],
    [[alive("done"), alive("merge_checking")], false],
    [[alive("done"), { status: "done", deleted: true }], false],
  ] as const)("answers for %j", (children, expected) => {
    expect(allChildrenDone(children)).toBe(expected);
  });
});
