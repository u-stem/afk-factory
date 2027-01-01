import { describe, expect, test } from "bun:test";

import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import { reviewDesignOf } from "@/server/application/review-design";
import {
  createFakeRunDesigns,
  createFakeRunRequirements,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { RunDesign } from "@/server/domain/design";
import type { DesignSectionKind } from "@/server/domain/design-sections";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const { run, item } = fakeContext(NOW);
const { deps } = createFakeSplitChild({ run });

const sectionsOf = (kinds: readonly DesignSectionKind[]) =>
  kinds.map((kind) => ({ kind, text: `About ${kind}` }));

const designOf = (over: Partial<RunDesign> = {}): RunDesign => ({
  runId: run.id,
  digest: "digest",
  costUsd: 1,
  activeMs: 1000,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
  createdAt: NOW,
  summary: "Own design",
  approach: "Do it.",
  files: [],
  openQuestions: [],
  ...over,
});

// 親の設計。2番目のサブタスクの、節の割り当てだけを変える。
function parentDesign(sections?: readonly DesignSectionKind[]): RunDesign {
  return designOf({
    runId: "parent-run",
    digest: "parent-digest",
    approvedDigest: "parent-digest",
    approvedEntry: null,
    approvedAt: NOW,
    summary: "Design of the parent",
    details: { impact: "The feed.", sections: sectionsOf(["data", "screen"]) },
    split: {
      children: [1, 2].map((order) => ({
        title: `Child ${order}`,
        description: `Part ${order}.`,
        criteria: [order],
        order,
        dependsOn: [],
        ...(sections === undefined ? {} : { sections }),
      })),
      noSplitReason: "",
    },
  });
}

function read(
  designs: readonly RunDesign[],
  child = true,
  runRequirements: Pick<
    RunRequirementsRepository,
    "findLatestOfFlow" | "findByRun"
  > = deps.runRequirements,
) {
  return reviewDesignOf(
    {
      ...deps,
      runRequirements,
      splits: child
        ? deps.splits
        : { ...deps.splits, findParentOf: () => undefined },
      runDesigns: createFakeRunDesigns(designs),
    },
    run,
    item.id,
  );
}

describe("reviewDesignOf", () => {
  test("reads the design of its own flow, though no one approved it", () => {
    const own = designOf({
      details: { impact: "None.", sections: sectionsOf(["security"]) },
    });

    expect(read([own, parentDesign()])).toEqual({
      design: expect.objectContaining(own),
      sections: ["security"],
      shared: false,
    });
  });

  test("leaves out a design that is older than the requirements of its flow", () => {
    const rewritten = createFakeRunRequirements(
      [
        {
          runId: run.id,
          digest: "digest",
          costUsd: 1,
          activeMs: 1000,
          approvedAt: NOW,
          approvedDigest: "digest",
          approvedEntry: null,
          createdAt: NOW,
          summary: "Rewritten",
          acceptanceCriteria: [],
          constraints: [],
          outOfScope: [],
          openQuestions: [],
        },
      ],
      undefined,
      () => 2,
    );

    expect(read([designOf()], false, rewritten)).toBeNull();
  });

  test("has no sections for a design that was written before the sections", () => {
    expect(read([designOf()])?.sections).toEqual([]);
  });

  test("reads the design of the parent with the sections of this sub-item", () => {
    const parent = parentDesign(["data"]);

    expect(read([parent])).toEqual({
      design: parent,
      sections: ["data"],
      shared: true,
    });
  });

  test("takes all the sections of the parent when none is assigned", () => {
    expect(read([parentDesign()])?.sections).toEqual(["data", "screen"]);
  });

  test("is null for an item without a design that is no sub-item", () => {
    expect(read([], false)).toBeNull();
  });

  describe("with a mockup", () => {
    const mockup = { outcome: "drawn", reason: null, assumptions: [] } as const;

    test("names the run that holds the mockup of its own design", () => {
      const own = designOf({
        mockup,
        details: { impact: "None.", sections: sectionsOf(["screen"]) },
      });

      expect(read([own], false)?.mockupRunId).toBe(run.id);
    });

    test.each<[string, readonly DesignSectionKind[], string | undefined]>([
      ["takes the screens", ["screen"], "parent-run"],
      ["does not take the screens", ["data"], undefined],
    ])("of a parent, when the child %s", (_name, sections, expected) => {
      expect(read([{ ...parentDesign(sections), mockup }])?.mockupRunId).toBe(
        expected,
      );
    });

    test("names no run when the mockup could not be made", () => {
      const own = designOf({
        mockup: { outcome: "failed", reason: "no_mockup" },
        details: { impact: "None.", sections: sectionsOf(["screen"]) },
      });

      expect(read([own], false)?.mockupRunId).toBeUndefined();
    });
  });
});
