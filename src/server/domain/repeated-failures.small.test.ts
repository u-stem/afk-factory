import { describe, expect, test } from "bun:test";

import {
  type FailedRun,
  findRepeatedFailures,
  REPEATED_FAILURE_EVIDENCE_LIMIT,
  REPEATED_FAILURE_THRESHOLD,
} from "@/server/domain/repeated-failures";

const BASE = new Date("2026-12-01T00:00:00.000Z").getTime();

function at(hours: number): Date {
  return new Date(BASE + hours * 60 * 60 * 1000);
}

function failed(
  id: string,
  overrides: Partial<FailedRun> & { readonly hours?: number } = {},
): FailedRun {
  const { hours = 0, ...rest } = overrides;
  return {
    runId: id,
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    failureKind: "checks_failed",
    failedCheck: "lint",
    claudeCodeVersions: [],
    startedAt: at(hours),
    failedAt: at(hours + 1),
    ...rest,
  };
}

// 同じ失敗が、しきい値の数だけ続いた記録。
function repeated(overrides: Partial<FailedRun> = {}): FailedRun[] {
  return Array.from({ length: REPEATED_FAILURE_THRESHOLD }, (_, index) =>
    failed(`run-${index}`, { hours: index, ...overrides }),
  );
}

// 検証の名前でも分ける、画面と CLI の分け方。
function find(runs: readonly FailedRun[]) {
  return findRepeatedFailures(runs, { byCheck: true });
}

describe("findRepeatedFailures", () => {
  describe("claudeCodeVersions", () => {
    test("lists the versions of the failed runs, the earliest failure first", () => {
      const runs = [
        failed("run-0", { hours: 0, claudeCodeVersions: ["2.1.1"] }),
        failed("run-1", { hours: 1, claudeCodeVersions: ["2.1.2", "2.1.3"] }),
        failed("run-2", { hours: 2, claudeCodeVersions: ["2.1.3"] }),
      ];

      expect(find(runs).groups[0]?.claudeCodeVersions).toEqual([
        "2.1.1",
        "2.1.2",
        "2.1.3",
      ]);
    });

    test("is empty when no failed run knows its version", () => {
      expect(find(repeated()).groups[0]?.claudeCodeVersions).toEqual([]);
    });

    test("reads the runs that the evidence leaves out", () => {
      const runs = Array.from(
        { length: REPEATED_FAILURE_EVIDENCE_LIMIT + 1 },
        (_, index) =>
          failed(`run-${index}`, {
            hours: index,
            claudeCodeVersions: [`2.1.${index}`],
          }),
      );

      expect(find(runs).groups[0]?.claudeCodeVersions).toHaveLength(
        REPEATED_FAILURE_EVIDENCE_LIMIT + 1,
      );
    });
  });

  test("reports the threshold it used", () => {
    expect(find([]).threshold).toBe(REPEATED_FAILURE_THRESHOLD);
  });

  test("reports nothing when no run failed", () => {
    expect(find([]).groups).toEqual([]);
  });

  test("does not report a failure that happened fewer times than the threshold", () => {
    const runs = repeated().slice(1);

    expect(find(runs).groups).toEqual([]);
  });

  test("reports a failure that happened as many times as the threshold", () => {
    expect(find(repeated()).groups).toHaveLength(1);
  });

  test("counts the runs of a group", () => {
    const runs = [...repeated(), failed("run-extra", { hours: 10 })];

    expect(find(runs).groups[0]?.runCount).toBe(4);
  });

  test("counts a work item once however many times it failed", () => {
    const runs = repeated({ workItemId: "item-1" });

    expect(find(runs).groups[0]?.workItemCount).toBe(1);
  });

  test("counts the distinct work items of a group", () => {
    const runs = repeated().map((run, index) => ({
      ...run,
      workItemId: `item-${index}`,
    }));

    expect(find(runs).groups[0]?.workItemCount).toBe(
      REPEATED_FAILURE_THRESHOLD,
    );
  });

  test("keeps the repository, the kind and the check of the group", () => {
    const [group] = find(repeated()).groups;

    expect([group?.repository, group?.failureKind, group?.failedCheck]).toEqual(
      ["acme/web", "checks_failed", "lint"],
    );
  });

  test("does not put failures of two repositories in one group", () => {
    const runs = repeated().map((run, index) => ({
      ...run,
      repository: index === 0 ? "acme/api" : "acme/web",
    }));

    expect(find(runs).groups).toEqual([]);
  });

  test("does not put failures of two kinds in one group", () => {
    const runs = repeated().map((run, index) => ({
      ...run,
      failureKind: index === 0 ? ("agent_error" as const) : run.failureKind,
      failedCheck: index === 0 ? null : run.failedCheck,
    }));

    expect(find(runs).groups).toEqual([]);
  });

  test("does not put failures of two checks in one group", () => {
    const runs = repeated().map((run, index) => ({
      ...run,
      failedCheck: index === 0 ? "test" : "lint",
    }));

    expect(find(runs).groups).toEqual([]);
  });

  test("ignores the check of a failure that is not a failed check", () => {
    const runs = repeated().map((run, index) => ({
      ...run,
      failureKind: "agent_error" as const,
      failedCheck: index === 0 ? "test" : "lint",
    }));

    expect(find(runs).groups[0]?.failedCheck).toBeNull();
  });

  test("groups failed checks that have no name together", () => {
    const runs = repeated({ failedCheck: null });

    expect(find(runs).groups[0]?.failedCheck).toBeNull();
  });

  test("takes the latest failure as the last failure of the group", () => {
    const runs = [
      failed("run-1", { hours: 5 }),
      failed("run-2", { hours: 9 }),
      failed("run-3", { hours: 2 }),
    ];

    expect(find(runs).groups[0]?.lastFailedAt).toEqual(at(10));
  });

  test("lists the runs of the group from the latest", () => {
    const runs = [
      failed("run-1", { hours: 5 }),
      failed("run-2", { hours: 9 }),
      failed("run-3", { hours: 2 }),
    ];

    expect(find(runs).groups[0]?.evidence.map((run) => run.runId)).toEqual([
      "run-2",
      "run-1",
      "run-3",
    ]);
  });

  test("lists only the ids, the attempt and the start of a run as evidence", () => {
    const runs = repeated().map((run) => ({ ...run, attempt: 2 }));

    expect(find(runs).groups[0]?.evidence[0]).toEqual({
      workItemId: "item-1",
      runId: "run-2",
      attempt: 2,
      startedAt: at(2),
    });
  });

  test("keeps only the latest runs as evidence", () => {
    const runs = Array.from(
      { length: REPEATED_FAILURE_EVIDENCE_LIMIT + 2 },
      (_, index) => failed(`run-${index}`, { hours: index }),
    );

    expect(find(runs).groups[0]?.evidence.map((run) => run.runId)).toEqual([
      "run-6",
      "run-5",
      "run-4",
      "run-3",
      "run-2",
    ]);
  });

  test("counts all the runs of a group even when the evidence is cut", () => {
    const runs = Array.from(
      { length: REPEATED_FAILURE_EVIDENCE_LIMIT + 2 },
      (_, index) => failed(`run-${index}`, { hours: index }),
    );

    expect(find(runs).groups[0]?.runCount).toBe(
      REPEATED_FAILURE_EVIDENCE_LIMIT + 2,
    );
  });

  test("puts the group with more runs first", () => {
    const fewer = repeated({
      repository: "acme/api",
      failureKind: "setup_failed",
      failedCheck: null,
    }).map((run) => ({ ...run, failedAt: at(100), runId: `api-${run.runId}` }));
    const more = [...repeated(), failed("run-extra", { hours: 3 })];

    expect(
      find([...fewer, ...more]).groups.map((group) => group.repository),
    ).toEqual(["acme/web", "acme/api"]);
  });

  test("puts the group that failed later first when the counts are equal", () => {
    const earlier = repeated({ repository: "acme/api" });
    const later = repeated({ repository: "acme/web" }).map((run) => ({
      ...run,
      runId: `web-${run.runId}`,
      failedAt: at(50),
    }));

    expect(
      find([...earlier, ...later]).groups.map((group) => group.repository),
    ).toEqual(["acme/web", "acme/api"]);
  });

  test("orders groups that tie by the repository, the kind and the check", () => {
    const groups = [
      { repository: "acme/web", failureKind: "setup_failed" as const },
      { repository: "acme/api", failureKind: "setup_failed" as const },
      { repository: "acme/api", failureKind: "agent_error" as const },
    ].flatMap((key) =>
      repeated({ ...key, failedCheck: null }).map((run) => ({
        ...run,
        runId: `${key.repository}-${key.failureKind}-${run.runId}`,
      })),
    );

    expect(
      find(groups).groups.map((group) => [group.repository, group.failureKind]),
    ).toEqual([
      ["acme/api", "agent_error"],
      ["acme/api", "setup_failed"],
      ["acme/web", "setup_failed"],
    ]);
  });

  test("orders groups that differ only in the check by the check", () => {
    const runs = ["test", "lint"].flatMap((check) =>
      repeated({ failedCheck: check }).map((run) => ({
        ...run,
        runId: `${check}-${run.runId}`,
      })),
    );

    expect(find(runs).groups.map((group) => group.failedCheck)).toEqual([
      "lint",
      "test",
    ]);
  });

  test("puts a group without a check before one with a check", () => {
    const runs = [null, "lint"].flatMap((check) =>
      repeated({ failedCheck: check }).map((run) => ({
        ...run,
        runId: `${check}-${run.runId}`,
      })),
    );

    expect(find(runs).groups.map((group) => group.failedCheck)).toEqual([
      null,
      "lint",
    ]);
  });

  test("puts a group without a check before one with a check even when the other came first", () => {
    // 同じ時刻の実行は ID の大きい方が先に来るので、名前のある組が先に集まる。
    const runs = [
      ...repeated({ failedCheck: "lint" }).map((run) => ({
        ...run,
        runId: `b-${run.runId}`,
      })),
      ...repeated({ failedCheck: null }).map((run) => ({
        ...run,
        runId: `a-${run.runId}`,
      })),
    ];

    expect(find(runs).groups.map((group) => group.failedCheck)).toEqual([
      null,
      "lint",
    ]);
  });

  test("orders the runs that failed at the same time by the id", () => {
    const runs = ["run-b", "run-a", "run-c"].map((id) =>
      failed(id, { hours: 1 }),
    );

    expect(find(runs).groups[0]?.evidence.map((run) => run.runId)).toEqual([
      "run-c",
      "run-b",
      "run-a",
    ]);
  });
});

describe("findRepeatedFailures without grouping by check", () => {
  const BY_KIND = { byCheck: false };

  // 検証の名前が違う3回の失敗。
  function differentChecks(): FailedRun[] {
    return ["lint", "test", "build"].map((check, index) =>
      failed(`run-${index}`, { hours: index, failedCheck: check }),
    );
  }

  test("puts failures of different checks in one group", () => {
    expect(
      findRepeatedFailures(differentChecks(), BY_KIND).groups[0]?.runCount,
    ).toBe(REPEATED_FAILURE_THRESHOLD);
  });

  test("does not carry the name of a check into the group", () => {
    expect(
      findRepeatedFailures(differentChecks(), BY_KIND).groups[0]?.failedCheck,
    ).toBeNull();
  });

  test("still reports nothing under the threshold", () => {
    expect(
      findRepeatedFailures(differentChecks().slice(1), BY_KIND).groups,
    ).toEqual([]);
  });

  test("still keeps failures of two kinds apart", () => {
    const runs = differentChecks().map((run, index) => ({
      ...run,
      failureKind: index === 0 ? ("agent_error" as const) : run.failureKind,
    }));

    expect(findRepeatedFailures(runs, BY_KIND).groups).toEqual([]);
  });

  test("lists the latest runs of the merged group as evidence", () => {
    expect(
      findRepeatedFailures(differentChecks(), BY_KIND).groups[0]?.evidence.map(
        (run) => run.runId,
      ),
    ).toEqual(["run-2", "run-1", "run-0"]);
  });
});
