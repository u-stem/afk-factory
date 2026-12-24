import { describe, expect, test } from "bun:test";

import {
  createFakeRunDesigns,
  createFakeRunRequirements,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { findSplitParentRecords } from "@/server/application/split-parent-records";
import type { RunDesign } from "@/server/domain/design";
import type { RunRequirements } from "@/server/domain/requirements";

const NOW = new Date("2026-12-24T09:00:00.000Z");

const RECORD = {
  digest: "digest",
  costUsd: 1,
  activeMs: 1000,
  approvedAt: NOW,
  approvedDigest: "digest",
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
  readonly requirements?: null;
  readonly approvedDigest?: string;
  /** 子の行の順番。省くと、2番目の子。 */
  readonly order?: number;
};

function find(options: Options = {}) {
  const { run } = fakeContext(NOW);
  return findSplitParentRecords(
    {
      splits: {
        findParentOf: () =>
          options.parentId === null ? undefined : "parent-1",
        findByParent: () =>
          options.split === null
            ? undefined
            : {
                parentId: "parent-1",
                runId: "run-2",
                approvedDigest: options.approvedDigest ?? "digest",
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
      runDesigns: createFakeRunDesigns(options.design === null ? [] : [DESIGN]),
      runRequirements: createFakeRunRequirements(
        options.requirements === null ? [] : [REQUIREMENTS],
        () => "run-1",
      ),
    },
    "child-1",
  );
}

describe("findSplitParentRecords", () => {
  test("finds the approved design, the requirements of its flow, and the child in the split", () => {
    expect(find()).toEqual({
      state: "found",
      requirements: expect.objectContaining(REQUIREMENTS),
      design: DESIGN,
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
  ])("tells that the records cannot be read for %s", (_name, options) => {
    expect(find(options)).toEqual({ state: "unreadable" });
  });

  test("finds no parent for an item that is no child", () => {
    expect(find({ parentId: null })).toEqual({ state: "none" });
  });
});
