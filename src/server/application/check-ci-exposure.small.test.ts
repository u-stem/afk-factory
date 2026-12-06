import { describe, expect, test } from "bun:test";

import {
  type CiCheckOutcome,
  createCheckCiExposure,
} from "@/server/application/check-ci-exposure";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  CiAcceptance,
  CiExposureCheck,
  CiFinding,
  CiSettings,
} from "@/server/domain/ci-exposure";
import { UNREADABLE } from "@/server/domain/ci-exposure";

const NOW = new Date("2026-12-05T09:00:00.000Z");
const EARLIER = new Date("2026-12-05T08:55:00.000Z");
const LATER = new Date("2026-12-05T09:00:30.000Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };

const SAFE = {
  actionsEnabled: true,
  repositorySecrets: [],
  organizationSecrets: [],
  environments: [],
  branchProtection: null,
  workflowPermissions: { tokenWrite: false, canApproveReviews: false },
  workflows: [],
} satisfies CiSettings;

const EXPOSED: CiSettings = { ...SAFE, repositorySecrets: ["NPM_TOKEN"] };

const ACCEPTED: CiAcceptance = {
  accepted: [NPM_TOKEN],
  decidedAt: EARLIER,
  choice: "accept",
};

const TARGET = { productId: "p1", fullName: "acme/web", githubId: "R_1" };

function record(
  overrides: {
    check?: CiExposureCheck | null;
    acceptance?: CiAcceptance | null;
    githubId?: string | null;
  } = {},
): CiRepositoryRecord {
  return {
    repository: {
      id: "r1",
      productId: "p1",
      fullName: "acme/web",
      githubId: overrides.githubId === undefined ? "R_1" : overrides.githubId,
    },
    check: overrides.check ?? null,
    acceptance: overrides.acceptance ?? null,
  };
}

type Options = {
  /** 名前で引いた行。undefined は、行がないこと。省くと、まだ調べていない行。 */
  stored?: CiRepositoryRecord | undefined;
  /** gh を待った後に、ID で読み直した行。省くと `stored` と同じ。 */
  reread?: CiRepositoryRecord | undefined;
  /** GitHub の答え。省くと、何も見つからない設定。 */
  answer?: GithubAnswer<CiSettings>;
  /** GitHub の答えを待った後の時刻。省くと、待つ前と同じ。 */
  afterRead?: Date;
};

// 偽の保存先と GitHub で組み立てる。問い合わせと書き込みを記録する。
function setUp(options: Options = {}) {
  const stored = "stored" in options ? options.stored : record();
  const reread = "reread" in options ? options.reread : stored;
  const reads: string[] = [];
  const recorded: [string, CiExposureCheck][] = [];
  const blocks = createStartBlocks();
  const clock = { current: NOW };
  const check = createCheckCiExposure({
    records: {
      findByName: () => stored,
      find: () => reread,
      recordCheck: (repositoryId, result) => {
        recorded.push([repositoryId, result]);
      },
    },
    source: {
      read: async (fullName) => {
        reads.push(fullName);
        clock.current = options.afterRead ?? NOW;
        return options.answer ?? { ok: true, value: SAFE };
      },
    },
    blocks,
    clock: { now: () => clock.current },
  });
  return { check, reads, recorded, blocks };
}

describe("createCheckCiExposure", () => {
  test("reuses a fresh safe result without asking GitHub", async () => {
    const world = setUp({
      stored: record({
        check: { findings: [], checkedAt: EARLIER, actionsEnabled: true },
      }),
    });

    await world.check(TARGET);

    expect(world.reads).toEqual([]);
  });

  test("asks GitHub when told not to reuse", async () => {
    const world = setUp({
      stored: record({
        check: { findings: [], checkedAt: EARLIER, actionsEnabled: true },
      }),
    });

    await world.check(TARGET, { reuse: false });

    expect(world.reads).toEqual(["acme/web"]);
  });

  test("asks GitHub again for a result that needs a decision", async () => {
    const world = setUp({
      stored: record({
        check: {
          findings: [NPM_TOKEN],
          checkedAt: EARLIER,
          actionsEnabled: true,
        },
      }),
    });

    await world.check(TARGET);

    expect(world.reads).toEqual(["acme/web"]);
  });

  test("records the findings with the time", async () => {
    const world = setUp({ answer: { ok: true, value: EXPOSED } });

    await world.check(TARGET);

    expect(world.recorded).toEqual([
      ["r1", { findings: [NPM_TOKEN], checkedAt: NOW, actionsEnabled: true }],
    ]);
  });

  test("records the time before asking GitHub", async () => {
    const world = setUp({ afterRead: LATER });

    await world.check(TARGET);

    expect(world.recorded).toEqual([
      ["r1", { findings: [], checkedAt: NOW, actionsEnabled: true }],
    ]);
  });

  test.each<[string, Options]>([
    ["safe", {}],
    [
      "accepted",
      {
        answer: { ok: true, value: EXPOSED },
        stored: record({ acceptance: ACCEPTED }),
      },
    ],
  ])("answers clear (%s)", async (_case, options) => {
    expect(await setUp(options).check(TARGET)).toEqual({ kind: "clear" });
  });

  test("answers that a decision is needed, with the row", async () => {
    const world = setUp({ answer: { ok: true, value: EXPOSED } });

    expect(await world.check(TARGET)).toEqual({
      kind: "needs_decision",
      repositoryId: "r1",
    });
  });

  test("clears the CI marks of the repository once clear", async () => {
    const world = setUp();
    world.blocks.set("item-1", { reason: "ci_exposure", repositoryId: "r1" });

    await world.check(TARGET);

    expect(world.blocks.get("item-1")).toBeUndefined();
  });

  test("keeps the CI marks while a decision is needed", async () => {
    const world = setUp({ answer: { ok: true, value: EXPOSED } });
    world.blocks.set("item-1", { reason: "ci_exposure", repositoryId: "r1" });

    await world.check(TARGET);

    expect(world.blocks.get("item-1")).toEqual({
      reason: "ci_exposure",
      repositoryId: "r1",
    });
  });

  test("uses an acceptance added while asking GitHub", async () => {
    const world = setUp({
      answer: { ok: true, value: EXPOSED },
      reread: record({ acceptance: ACCEPTED }),
    });

    expect(await world.check(TARGET)).toEqual({ kind: "clear" });
  });

  test("does not record a row removed while asking GitHub", async () => {
    const world = setUp({ reread: undefined });

    await world.check(TARGET);

    expect(world.recorded).toEqual([]);
  });

  test("does not record over a newer stored check", async () => {
    const world = setUp({
      reread: record({
        check: { findings: [], checkedAt: LATER, actionsEnabled: true },
      }),
    });

    await world.check(TARGET);

    expect(world.recorded).toEqual([]);
  });

  test("records over a stored check made at the same moment", async () => {
    const world = setUp({
      reread: record({
        check: { findings: [], checkedAt: NOW, actionsEnabled: true },
      }),
    });

    await world.check(TARGET);

    expect(world.recorded).toEqual([
      ["r1", { findings: [], checkedAt: NOW, actionsEnabled: true }],
    ]);
  });

  test("answers from a newer stored check that needs a decision", async () => {
    const world = setUp({
      reread: record({
        check: {
          findings: [NPM_TOKEN],
          checkedAt: LATER,
          actionsEnabled: true,
        },
      }),
    });

    expect(await world.check(TARGET)).toEqual({
      kind: "needs_decision",
      repositoryId: "r1",
    });
  });

  test("keeps the CI marks when a newer stored check needs a decision", async () => {
    const world = setUp({
      reread: record({
        check: {
          findings: [NPM_TOKEN],
          checkedAt: LATER,
          actionsEnabled: true,
        },
      }),
    });
    world.blocks.set("item-1", { reason: "ci_exposure", repositoryId: "r1" });

    await world.check(TARGET);

    expect(world.blocks.get("item-1")).toEqual({
      reason: "ci_exposure",
      repositoryId: "r1",
    });
  });

  test("answers clear from a newer stored check that is safe", async () => {
    const world = setUp({
      answer: { ok: true, value: EXPOSED },
      reread: record({
        check: { findings: [], checkedAt: LATER, actionsEnabled: true },
      }),
    });

    expect(await world.check(TARGET)).toEqual({ kind: "clear" });
  });

  test("returns the gh failure", async () => {
    const world = setUp({ answer: { ok: false, failure: "gh_network" } });

    expect(await world.check(TARGET)).toEqual({
      kind: "failed",
      failure: "gh_network",
    });
  });

  test("records nothing when gh fails", async () => {
    const world = setUp({ answer: { ok: false, failure: "gh_network" } });

    await world.check(TARGET);

    expect(world.recorded).toEqual([]);
  });

  test("checks a repository without a product without recording", async () => {
    const world = setUp();

    await world.check({ ...TARGET, productId: null });

    expect(world.recorded).toEqual([]);
  });

  test.each<[string, CiSettings, CiCheckOutcome]>([
    ["safe", SAFE, { kind: "clear" }],
    ["exposed", EXPOSED, { kind: "needs_decision", repositoryId: null }],
  ])(
    "answers for a repository without a row (%s)",
    async (_case, settings, outcome) => {
      const world = setUp({
        stored: undefined,
        answer: { ok: true, value: settings },
      });

      expect(await world.check(TARGET)).toEqual(outcome);
    },
  );

  test("does not use the row of another repository that holds the name", async () => {
    const world = setUp({ stored: record({ githubId: "R_2" }) });

    await world.check(TARGET);

    expect(world.recorded).toEqual([]);
  });

  test.each<
    [
      string,
      CiRepositoryRecord,
      typeof TARGET | { productId: string; fullName: string; githubId: null },
    ]
  >([
    ["the row has no id", record({ githubId: null }), TARGET],
    ["the check has no id", record(), { ...TARGET, githubId: null }],
  ])(
    "uses the row when an id is missing (%s)",
    async (_case, stored, target) => {
      const world = setUp({ stored });

      await world.check(target);

      expect(world.recorded).toHaveLength(1);
    },
  );

  // 読めなかった Actions の状態は、有効とみなす。CI のファイルの変更を止める側に倒すため。
  test.each<[string, CiSettings, boolean]>([
    ["disabled", { actionsEnabled: false }, false],
    ["unreadable", { ...SAFE, actionsEnabled: UNREADABLE }, true],
  ])(
    "records whether Actions was enabled (%s)",
    async (_case, value, expected) => {
      const world = setUp({ answer: { ok: true, value } });

      await world.check(TARGET);

      expect(world.recorded[0]?.[1].actionsEnabled).toBe(expected);
    },
  );
});
