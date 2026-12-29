import { describe, expect, test } from "bun:test";

import { createAddImprovementProposal } from "@/server/application/add-improvement-proposal";
import type { ImprovementProposalStore } from "@/server/application/ports/improvement-proposal-store";
import type { RepeatedFailureFilter } from "@/server/application/ports/repeated-failure-source";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  IMPROVEMENT_MIN_MERGES,
  IMPROVEMENT_WINDOW_MS,
  type ProposalRecord,
} from "@/server/domain/improvement-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { Product } from "@/server/domain/product";
import { REPEATED_FAILURE_THRESHOLD } from "@/server/domain/repeated-failures";
import type { FailedRun } from "@/server/domain/repeated-failures";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-13T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

const PRODUCT: Product = {
  id: "product-web",
  name: "Web",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "repo-web", fullName: "acme/web", githubId: null }],
  extension: null,
  workItemCount: 0,
};

// 失敗した実行。同じ失敗が、2つのタスクにまたがって、しきい値の数だけ続く。
function failedRun(
  index: number,
  overrides: Partial<FailedRun> = {},
): FailedRun {
  return {
    runId: `run-${index}`,
    workItemId: `item-${index % 2}`,
    attempt: 1,
    repository: "acme/web",
    failureKind: "checks_failed",
    failedCheck: "lint",
    claudeCodeVersions: [],
    startedAt: daysAgo(index + 1),
    failedAt: daysAgo(index + 1),
    ...overrides,
  };
}

const REPEATED: readonly FailedRun[] = Array.from(
  { length: REPEATED_FAILURE_THRESHOLD },
  (_, index) => failedRun(index),
);

type Options = {
  runs?: readonly FailedRun[];
  open?: number;
  /** 終わっていない再発防止のタスクの数の上限。省くと、既定。 */
  openLimit?: number;
  records?: readonly ProposalRecord[];
  merged?: number;
  /** 登録しているリポジトリ。省くと、プロダクトの `acme/web`。 */
  registered?: readonly string[];
  product?: Product | undefined;
  stopped?: boolean | "before_add";
  readError?: Error;
};

// 偽の ports で1回分を組み立て、読んだ条件と、足したタスクを記録する。
function setUp(options: Options = {}) {
  const reads: {
    period: MetricsPeriod;
    filter: RepeatedFailureFilter | undefined;
  }[] = [];
  const added: { item: NewWorkItem; proposal: unknown }[] = [];
  const counted: Date[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let reading = 0;
  let stopped = options.stopped === true;
  const proposals: ImprovementProposalStore = {
    list: () => options.records ?? [],
    countUnfinished: () => options.open ?? 0,
    countMergedSince: (since) => {
      counted.push(since);
      return options.merged ?? 0;
    },
    add: (input) => {
      added.push(input);
    },
  };
  const run = createAddImprovementProposal({
    failures: {
      read: (period, filter) => {
        reads.push({ period, filter });
        if (options.readError !== undefined) throw options.readError;
        return options.runs ?? REPEATED;
      },
    },
    products: {
      findById: () => ("product" in options ? options.product : PRODUCT),
      listRegisteredRepositories: () =>
        (options.registered ?? ["acme/web"]).map((fullName, index) => ({
          id: `repo-${index}`,
          productId: "product-web",
          fullName,
          githubId: null,
        })),
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        improvementOpenItemLimit:
          options.openLimit ??
          DEFAULT_FACTORY_SETTINGS.improvementOpenItemLimit,
      }),
    },
    proposals,
    clock: {
      now: () => {
        if (options.stopped === "before_add") stopped = true;
        return NOW;
      },
    },
    idGenerator: {
      generate: () => {
        reading += 1;
        return `item-new-${reading}`;
      },
    },
    dateOf: (ms) => new Date(ms),
    isStopped: () => stopped,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { run, reads, added, counted, logs, errors };
}

describe("createAddImprovementProposal", () => {
  test("adds one held improvement item for a failure that repeats", async () => {
    const { run, added } = setUp();

    await run();

    expect(added).toHaveLength(1);
  });

  test.each([
    [1, 1],
    [2, 0],
  ])(
    "adds %s to %s more proposals when the limit is two",
    async (open, more) => {
      const { run, added } = setUp({ open, openLimit: 2 });

      await run();

      expect(added).toHaveLength(more);
    },
  );

  test("makes an item of the chore kind, held, with the source of an improvement", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.item).toEqual(
      expect.objectContaining({
        id: "item-new-1",
        kind: "chore",
        status: "on_hold",
        source: "improvement",
        productId: "product-web",
        repository: "acme/web",
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
  });

  test("writes the title of the template", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.item.title).toBe(
      "繰り返す失敗を直す: 検証が通りませんでした",
    );
  });

  test("records the failure that the item came from", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.proposal).toEqual({
      repository: "acme/web",
      failureKind: "checks_failed",
      failedCheck: "lint",
    });
  });

  test("logs a fixed text with the repository only", async () => {
    const { run, logs } = setUp();

    await run();

    expect(logs).toEqual(["Added an improvement proposal for acme/web"]);
  });

  test("reads the failures of the window without the runs of the improvements", async () => {
    const { run, reads } = setUp();

    await run();

    expect(reads).toEqual([
      {
        period: {
          since: new Date(NOW.getTime() - IMPROVEMENT_WINDOW_MS),
          until: null,
        },
        filter: { excludeSource: "improvement" },
      },
    ]);
  });

  test("groups the failures by the check as well", async () => {
    const { run, added } = setUp({
      runs: [
        ...REPEATED,
        ...REPEATED.map((failed, index) =>
          failedRun(index + 10, {
            failedCheck: "test",
            workItemId: failed.workItemId,
          }),
        ),
      ],
    });

    await run();

    expect(added[0]?.proposal).toMatchObject({ failedCheck: "lint" });
  });

  test("adds nothing when no failure repeats", async () => {
    const { run, added } = setUp({ runs: REPEATED.slice(1) });

    await run();

    expect(added).toEqual([]);
  });

  test("adds nothing for a kind of failure that a change of the repository cannot fix", async () => {
    const { run, added } = setUp({
      runs: REPEATED.map((failed) => ({
        ...failed,
        failureKind: "time_exceeded" as const,
        failedCheck: null,
      })),
    });

    await run();

    expect(added).toEqual([]);
  });

  test("adds nothing for a failure of a single work item", async () => {
    const { run, added } = setUp({
      runs: REPEATED.map((failed) => ({ ...failed, workItemId: "item-0" })),
    });

    await run();

    expect(added).toEqual([]);
  });

  test("adds nothing for a repository that is not registered", async () => {
    const { run, added } = setUp({ registered: [] });

    await run();

    expect(added).toEqual([]);
  });

  test("adds nothing for a repository that is registered in two products", async () => {
    const { run, added } = setUp({ registered: ["acme/web", "ACME/web"] });

    await run();

    expect(added).toEqual([]);
  });

  describe("the caps", () => {
    test("adds nothing while a proposal is not finished", async () => {
      const { run, added } = setUp({ open: 1 });

      await run();

      expect(added).toEqual([]);
    });

    test("reads no failure while a proposal is not finished", async () => {
      const { run, reads } = setUp({ open: 1 });

      await run();

      expect(reads).toEqual([]);
    });

    test("adds nothing when too few items were merged since the last proposal", async () => {
      const { run, added } = setUp({
        records: [record("acme/api", "setup_failed", null)],
        merged: IMPROVEMENT_MIN_MERGES - 1,
      });

      await run();

      expect(added).toEqual([]);
    });

    test("adds a proposal when enough items were merged since the last proposal", async () => {
      const { run, added } = setUp({
        records: [record("acme/api", "setup_failed", null)],
        merged: IMPROVEMENT_MIN_MERGES,
      });

      await run();

      expect(added).toHaveLength(1);
    });

    test("counts the merges from the time of the newest proposal", async () => {
      const { run, counted } = setUp({
        records: [
          record("acme/api", "setup_failed", null, { createdAt: daysAgo(50) }),
          record("acme/api", "missing_trailer", null, {
            createdAt: daysAgo(40),
          }),
        ],
        merged: IMPROVEMENT_MIN_MERGES,
      });

      await run();

      expect(counted).toEqual([daysAgo(40)]);
    });

    test("does not count the merges when no proposal was made", async () => {
      const { run, counted } = setUp();

      await run();

      expect(counted).toEqual([]);
    });

    test("adds nothing for the same failure that an unfinished proposal came from", async () => {
      const { run, added } = setUp({
        records: [record("acme/web", "checks_failed", "lint")],
        merged: IMPROVEMENT_MIN_MERGES,
      });

      await run();

      expect(added).toEqual([]);
    });
  });

  describe("when it cannot add", () => {
    test("adds nothing when the server is stopped", async () => {
      const { run, reads } = setUp({ stopped: true });

      await run();

      expect(reads).toEqual([]);
    });

    test("adds nothing when the server stops before it writes", async () => {
      const { run, added } = setUp({ stopped: "before_add" });

      await run();

      expect(added).toEqual([]);
    });

    test("skips a proposal for a product that is gone and logs it", async () => {
      const { run, logs, added } = setUp({ product: undefined });

      await run();

      expect([added, logs]).toEqual([
        [],
        ["Skipped the improvement proposal for acme/web: could not place it"],
      ]);
    });

    test("passes an error to the handler and ends the round", async () => {
      const failure = new Error("SECRET");
      const { run, errors, logs } = setUp({ readError: failure });

      await run();

      expect([errors, logs]).toEqual([[failure], []]);
    });
  });
});

function record(
  repository: string,
  failureKind: ProposalRecord["failureKind"],
  failedCheck: string | null,
  overrides: Partial<ProposalRecord> = {},
): ProposalRecord {
  return {
    repository,
    failureKind,
    failedCheck,
    createdAt: daysAgo(60),
    workItem: { status: "on_hold", finishedAt: null, deletedAt: null },
    ...overrides,
  };
}
