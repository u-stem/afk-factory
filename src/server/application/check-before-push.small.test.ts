import { describe, expect, test } from "bun:test";

import { createCheckBeforePush } from "@/server/application/check-before-push";
import type { CiCheckOutcome } from "@/server/application/check-ci-exposure";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  CiAcceptance,
  CiExposureCheck,
  CiFinding,
} from "@/server/domain/ci-exposure";

const AT = new Date("2026-12-06T09:00:00.000Z");
const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
const EXPOSED: CiExposureCheck = {
  findings: [NPM_TOKEN],
  checkedAt: AT,
  actionsEnabled: true,
};
const TARGET = { workItemId: "item-1", productId: "p1", fullName: "acme/web" };

function record(
  check: CiExposureCheck,
  acceptance: CiAcceptance | null,
): CiRepositoryRecord {
  return {
    repository: {
      id: "r1",
      productId: "p1",
      fullName: "acme/web",
      githubId: "R_1",
    },
    check,
    acceptance,
  };
}

const SAFE = record({ ...EXPOSED, findings: [] }, null);

function setUp(
  outcome: CiCheckOutcome,
  stored: CiRepositoryRecord | undefined,
) {
  const blocks = createStartBlocks();
  const asked: unknown[] = [];
  const check = createCheckBeforePush({
    checkCiExposure: async (target) => {
      asked.push(target);
      return outcome;
    },
    records: { findByName: () => stored },
    blocks,
  });
  return { check, blocks, asked };
}

describe("createCheckBeforePush", () => {
  test("asks the CI check with the product and the name of the run", async () => {
    const world = setUp({ kind: "clear" }, SAFE);

    await world.check(TARGET);

    expect(world.asked).toEqual([
      { productId: "p1", fullName: "acme/web", githubId: null },
    ]);
  });

  test.each<
    [string, CiCheckOutcome, CiRepositoryRecord | undefined, string | null]
  >([
    [
      "a decision needed",
      { kind: "needs_decision", repositoryId: "r1" },
      SAFE,
      "p1",
    ],
    ["gh failed", { kind: "failed", failure: "gh_network" }, SAFE, "p1"],
    ["no row", { kind: "clear" }, undefined, "p1"],
    ["no product", { kind: "clear" }, undefined, null],
  ])("blocks the push (%s)", async (_case, outcome, stored, productId) => {
    const world = setUp(outcome, stored);

    expect(await world.check({ ...TARGET, productId })).toEqual({
      kind: "blocked",
    });
  });

  test.each<
    [
      string,
      CiCheckOutcome,
      CiRepositoryRecord | undefined,
      string | null,
      string | null,
    ]
  >([
    [
      "a decision needed",
      { kind: "needs_decision", repositoryId: "r1" },
      SAFE,
      "p1",
      "r1",
    ],
    ["gh failed", { kind: "failed", failure: "gh_network" }, SAFE, "p1", null],
    ["no row", { kind: "clear" }, undefined, "p1", null],
    ["no product", { kind: "clear" }, undefined, null, null],
  ])(
    "marks the work item with the CI mark (%s)",
    async (_case, outcome, stored, productId, repositoryId) => {
      const world = setUp(outcome, stored);

      await world.check({ ...TARGET, productId });

      expect(world.blocks.get("item-1")).toEqual({
        reason: "ci_exposure",
        repositoryId,
      });
    },
  );

  test.each<[string, CiRepositoryRecord, boolean]>([
    [
      "held",
      record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: AT,
        choice: "hold_ci_files",
      }),
      true,
    ],
    [
      "accepted",
      record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: AT,
        choice: "accept",
      }),
      false,
    ],
    [
      "Actions disabled",
      record({ ...EXPOSED, findings: [], actionsEnabled: false }, null),
      false,
    ],
    ["safe", SAFE, true],
  ])("tells whether to hold the CI files (%s)", async (_case, stored, hold) => {
    const world = setUp({ kind: "clear" }, stored);

    expect(await world.check(TARGET)).toEqual({
      kind: "clear",
      holdCiFiles: hold,
    });
  });

  test("leaves the work item unmarked when the push may go", async () => {
    const world = setUp({ kind: "clear" }, SAFE);

    await world.check(TARGET);

    expect(world.blocks.get("item-1")).toBeUndefined();
  });
});
