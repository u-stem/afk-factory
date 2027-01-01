import { describe, expect, test } from "bun:test";

import {
  createFakeRunDesigns,
  createFakeRunRequirements,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  findApprovedMeasure,
  findSplitParentRecords,
  NO_MEASURE,
  parentApprovalLines,
  type SplitParentDeps,
  withParentMeasure,
} from "@/server/application/split-parent-records";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { RunDesign } from "@/server/domain/design";
import type { RunRequirements } from "@/server/domain/requirements";

const NOW = new Date("2026-12-24T09:00:00.000Z");

const RECORD = {
  digest: "digest",
  costUsd: 1,
  activeMs: 1000,
  approvedAt: NOW,
  approvedDigest: "digest",
  approvedEntry: null,
  createdAt: NOW,
};

// 設計は、やり直しの実行(`run-2`)が書き、要件は、流れの最初の実行(`run-1`)が書いた。
const DESIGN: RunDesign = {
  ...RECORD,
  runId: "run-2",
  summary: "Add a search box",
  approach: "Filter the list.",
  files: [],
  openQuestions: [],
  split: {
    children: [1, 2].map((order) => ({
      title: `Child ${order}`,
      description: `Part ${order}.`,
      criteria: [order],
      order,
      dependsOn: [],
      sections: [],
    })),
    noSplitReason: "",
  },
};
const { split: _split, ...UNSPLIT } = DESIGN;
const REQUIREMENTS: RunRequirements = {
  ...RECORD,
  runId: "run-1",
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title"],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
};

type Options = {
  readonly parentId?: string | null;
  readonly split?: null;
  readonly run?: null;
  readonly design?: RunDesign | null;
  readonly requirements?: RunRequirements | null;
  readonly approvedDigest?: string;
  /** サブタスクの行の順番。省くと、2番目のサブタスク。 */
  readonly order?: number;
  readonly unsplit?: boolean;
};

function depsOf(options: Options): SplitParentDeps {
  const { run } = fakeContext(NOW);
  return {
    splits: {
      findParentOf: () => (options.parentId === null ? undefined : "parent-1"),
      findByParent: () =>
        options.split === null
          ? undefined
          : {
              parentId: "parent-1",
              runId: "run-2",
              approvedDigest: options.approvedDigest ?? "digest",
              approvedEntry: null,
              createdAt: NOW,
            },
      listChildren: () => [
        {
          childId: "child-1",
          parentId: "parent-1",
          order: options.order ?? 2,
          dependsOn: [],
          criteria: [2],
        },
      ],
    },
    runs: {
      findById: (id) =>
        options.run === null
          ? undefined
          : { ...run, id, continuesRunId: "run-1" },
    },
    runDesigns: createFakeRunDesigns(
      options.design === null
        ? []
        : [options.unsplit === true ? UNSPLIT : (options.design ?? DESIGN)],
    ),
    runRequirements: createFakeRunRequirements(
      options.requirements === null
        ? []
        : [options.requirements ?? REQUIREMENTS],
      () => "run-1",
    ),
  };
}

function find(options: Options = {}) {
  return findSplitParentRecords(depsOf(options), "child-1");
}

describe("parentApprovalLines", () => {
  const linesOf = (options: Options) =>
    parentApprovalLines(depsOf(options), "child-1");

  test.each<[string, "mcp" | "screen", "mcp" | "screen", string[]]>([
    ["both documents", "mcp", "mcp", ["要件と設計: 親のタスクで MCP から承認"]],
    ["the design only", "screen", "mcp", ["設計: 親のタスクで MCP から承認"]],
    [
      "the requirements only",
      "mcp",
      "screen",
      ["要件: 親のタスクで MCP から承認"],
    ],
    ["neither document", "screen", "screen", []],
  ])(
    "names what was approved over MCP for the parent (%s)",
    (_, requirements, design, lines) => {
      expect(
        linesOf({
          requirements: { ...REQUIREMENTS, approvedEntry: requirements },
          design: { ...DESIGN, approvedEntry: design },
        }),
      ).toEqual(lines);
    },
  );

  test.each<[string, Options]>([
    [
      "approved on the screen",
      { design: { ...DESIGN, approvedEntry: "screen" } },
    ],
    ["approved before the entry was kept", {}],
    ["of an item that was not split", { parentId: null }],
    ["that cannot be read", { design: null }],
  ])("tells nothing for a design of the parent %s", (_, options) => {
    expect(linesOf(options)).toEqual([]);
  });
});

describe("findSplitParentRecords", () => {
  test("finds the approved design, the requirements of its flow, and the child in the split", () => {
    expect(find()).toEqual({
      state: "found",
      parentId: "parent-1",
      requirements: expect.objectContaining(REQUIREMENTS),
      design: DESIGN,
      children: DESIGN.split?.children ?? [],
      child: expect.objectContaining({ title: "Child 2" }),
    });
  });

  test.each<[string, Options]>([
    ["a child whose split is gone", { split: null }],
    ["a child whose parent run is gone", { run: null }],
    ["a design that cannot be read", { design: null }],
    ["requirements that cannot be read", { requirements: null }],
    ["a design that is not the approved one", { approvedDigest: "other" }],
    ["a child that the split does not have", { order: 3 }],
    ["a design that does not split", { unsplit: true }],
  ])("tells that the records cannot be read for %s", (_name, options) => {
    expect(find(options)).toEqual({ state: "unreadable" });
  });

  test("finds no parent for an item that is no child", () => {
    expect(find({ parentId: null })).toEqual({ state: "none" });
  });
});

describe("withParentMeasure", () => {
  const { run, item } = fakeContext(NOW);
  const { deps } = createFakeSplitChild({ run });
  const OWN = {
    acceptanceCriteria: ["The box has a label"],
    constraints: ["Keep the label short"],
    outOfScope: ["Icons"],
    summary: "The box has a label",
    openQuestions: ["Which label?"],
  };

  test("has the criteria that the child takes, and all the constraints of the parent", () => {
    expect(withParentMeasure(deps, item.id, NO_MEASURE)).toEqual({
      acceptanceCriteria: ["The list narrows"],
      constraints: ["Keep the order of the parent"],
      outOfScope: ["Searching the body of the parent"],
      summary: "Readers can search the posts",
      openQuestions: [],
      inherited: true,
    });
  });

  test("keeps the criteria of a child that has its own requirements", () => {
    expect(withParentMeasure(deps, item.id, OWN)).toEqual({
      acceptanceCriteria: ["The box has a label"],
      constraints: ["Keep the order of the parent", "Keep the label short"],
      outOfScope: ["Searching the body of the parent", "Icons"],
      summary: "The box has a label",
      openQuestions: ["Which label?"],
      inherited: true,
    });
  });

  test("changes nothing for an item that is no child", () => {
    const splits = { ...deps.splits, findParentOf: () => undefined };

    expect(withParentMeasure({ ...deps, splits }, item.id, OWN)).toEqual(OWN);
  });
});

describe("findApprovedMeasure", () => {
  const { run, item, deps } = fakeContext(NOW);
  const find = (
    requirements: readonly RunRequirements[],
    of: typeof run | undefined = run,
  ) =>
    findApprovedMeasure(
      {
        ...deps,
        splits: { ...deps.splits, findParentOf: () => undefined },
        runRequirements: createFakeRunRequirements(requirements),
      },
      of,
      item.id,
    );

  test("has the approved requirements of the flow", () => {
    expect(find([{ ...REQUIREMENTS, runId: run.id }])).toMatchObject({
      acceptanceCriteria: ["The list narrows by title"],
    });
  });

  test("leaves out requirements that nobody approved", () => {
    expect(
      find([
        {
          ...REQUIREMENTS,
          runId: run.id,
          approvedAt: null,
          approvedDigest: null,
          approvedEntry: null,
        },
      ]),
    ).toEqual(NO_MEASURE);
  });

  test("is empty for a flow without requirements", () => {
    expect(find([])).toEqual(NO_MEASURE);
  });

  test("still has the part of the parent when the run is gone", () => {
    const child = createFakeSplitChild({ run });

    expect(findApprovedMeasure(child.deps, undefined, item.id)).toMatchObject({
      constraints: ["Keep the order of the parent"],
    });
  });
});
