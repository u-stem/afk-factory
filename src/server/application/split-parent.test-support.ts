import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import {
  createFakeRunDesigns,
  createFakeRunRequirements,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { RunDesign } from "@/server/domain/design";
import type { RunRequirements } from "@/server/domain/requirements";
import type {
  ChildArrival,
  SplitSibling,
} from "@/server/domain/work-item-split";

const recordAt = (at: Date) => ({
  runId: "parent-run",
  digest: "parent-digest",
  costUsd: 1,
  activeMs: 1000,
  approvedAt: at,
  approvedDigest: "parent-digest",
  approvedEntry: null,
  createdAt: at,
});

// 親の要件。サブタスクは、2番目の受け入れ条件だけを受け持つ。
const parentRequirements = (at: Date): RunRequirements => ({
  ...recordAt(at),
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The box is above the list", "The list narrows"],
  constraints: ["Keep the order of the parent"],
  outOfScope: ["Searching the body of the parent"],
  openQuestions: [],
});

const parentDesign = (at: Date): RunDesign => ({
  ...recordAt(at),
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
});

/**
 * 設計で分けた2番目のサブタスクの、分割と親の記録の偽の保存先。
 *
 * どのタスクの ID を渡しても、そのタスクをサブタスクとして答える。
 *
 * @param own `run` はサブタスクの実行、`requirements` はサブタスクが自分の流れで持つ要件、`siblings` は、着いたことを書いたときに返す、ほかのサブタスク。`impactGone` は、影響の範囲を書く前の設計にするか。
 */
export function createFakeSplitChild(own: {
  readonly run: Run;
  readonly requirements?: readonly RunRequirements[];
  readonly siblings?: readonly SplitSibling[];
  readonly impactGone?: boolean;
}) {
  const at = own.run.startedAt;
  const parent = recordAt(at);
  const base = fakeContext(at);
  const arrivals: ChildArrival[] = [];
  const splits: Pick<
    WorkItemSplitRepository,
    "findParentOf" | "findByParent" | "listChildren" | "recordArrival"
  > = {
    findParentOf: () => "parent",
    findByParent: () => ({
      parentId: "parent",
      runId: parent.runId,
      approvedDigest: parent.digest,
      approvedEntry: null,
      createdAt: at,
    }),
    listChildren: () => [
      {
        childId: base.item.id,
        parentId: "parent",
        order: 2,
        dependsOn: [],
        criteria: [2],
      },
    ],
    recordArrival: (_childId, arrival) => {
      arrivals.push(arrival);
      return own.siblings ?? [];
    },
  };
  return {
    arrivals,
    deps: {
      splits,
      runs: {
        ...base.deps.runs,
        findById: (id: string): Run | undefined =>
          id === parent.runId
            ? { ...own.run, id, originRunId: null, continuesRunId: null }
            : own.run,
      },
      runDesigns: createFakeRunDesigns([
        {
          ...parentDesign(at),
          ...(own.impactGone === true
            ? {}
            : {
                details: {
                  impact: "The feed uses the same list.",
                  sections: [],
                },
              }),
        },
      ]),
      runRequirements: createFakeRunRequirements([
        parentRequirements(at),
        ...(own.requirements ?? []),
      ]),
    },
  };
}
