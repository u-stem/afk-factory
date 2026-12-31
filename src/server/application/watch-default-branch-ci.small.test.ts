import { describe, expect, test } from "bun:test";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { ActiveScheduledCheck } from "@/server/application/ports/scheduled-check-round-store";
import { createWatchDefaultBranchCi } from "@/server/application/watch-default-branch-ci";
import type { DefaultBranchCi } from "@/server/domain/post-merge";
import { NO_STREAKS } from "@/server/domain/scheduled-check-round";

const NOW = new Date("2026-12-31T00:00:00.000Z");
const HEAD = "a".repeat(40);

function check(
  id: string,
  overrides: Partial<ActiveScheduledCheck> = {},
): ActiveScheduledCheck {
  return {
    id,
    productId: "p1",
    repositoryId: "r1",
    repository: "acme/web",
    name: `check-${id}`,
    approvedCommand: "bun audit",
    schedule: { cadence: "daily", minuteOfDay: 540 },
    passGhLogin: false,
    nextDueAt: new Date("2026-12-31T09:00:00.000Z"),
    requestedAt: null,
    retryAt: null,
    attemptId: null,
    streaks: NO_STREAKS,
    block: null,
    ...overrides,
  };
}

// 既定のブランチの先頭の CI の答え。落ちた手順の名前を並べる。
function ci(
  ...failedSteps: readonly string[]
): GithubAnswer<DefaultBranchCi | null> {
  return { ok: true, value: { headSha: HEAD, failedSteps } };
}

const FAILED = ci("Run bun audit");

type Options = {
  readonly checks?: readonly ActiveScheduledCheck[];
  /** 既定のブランチの CI の答え。リポジトリの名前から引く。ないリポジトリは、CI が落ちている。 */
  readonly answers?: Readonly<
    Record<string, GithubAnswer<DefaultBranchCi | null>>
  >;
  /** 前に足したタスクが終わっていない点検の名前。 */
  readonly open?: readonly string[];
  /** 同じコミットで、もう頼んである点検の ID。 */
  readonly asked?: readonly string[];
  readonly stopped?: boolean | "after_read";
  readonly fails?: boolean;
};

// 偽の ports で1回分を組み立て、問い合わせと頼みを記録する。
function setUp(options: Options = {}) {
  const answers = { ...options.answers };
  const reads: string[] = [];
  const requests: [string, string, Date][] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let woken = 0;
  let stopped = options.stopped === true;
  const watch = createWatchDefaultBranchCi({
    rounds: {
      listActive: () => {
        if (options.fails === true) throw new Error("broken row");
        return options.checks ?? [check("c1")];
      },
      requestForCiFailure: (checkId, headSha, at) => {
        if (options.asked?.includes(checkId) === true) return false;
        requests.push([checkId, headSha, at]);
        return true;
      },
    },
    problems: {
      hasOpenItem: ({ name }) => options.open?.includes(name) === true,
    },
    github: {
      readDefaultBranchCi: async (fullName) => {
        reads.push(fullName);
        if (options.stopped === "after_read") stopped = true;
        return answers[fullName] ?? FAILED;
      },
    },
    clock: { now: () => NOW },
    isStopped: () => stopped,
    onRequested: () => {
      woken += 1;
    },
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    watch,
    reads,
    requests,
    logs,
    errors,
    woken: () => woken,
    answer: (fullName: string, value: GithubAnswer<DefaultBranchCi | null>) => {
      answers[fullName] = value;
    },
  };
}

describe("a CI that failed at the command of a check", () => {
  test("asks for every check of the command, for the commit that failed", async () => {
    const { watch, requests } = setUp({ checks: [check("c1"), check("c2")] });

    await watch();

    expect(requests).toEqual([
      ["c1", HEAD, NOW],
      ["c2", HEAD, NOW],
    ]);
  });

  test("wakes the runner once for all the checks", async () => {
    const { watch, woken } = setUp({ checks: [check("c1"), check("c2")] });

    await watch();

    expect(woken()).toBe(1);
  });

  test("does not wake the runner for a commit that was already asked for", async () => {
    const { watch, woken } = setUp({ asked: ["c1"] });

    await watch();

    expect(woken()).toBe(0);
  });

  test("logs the check by its ID only", async () => {
    const { watch, logs } = setUp();

    await watch();

    expect(logs).toEqual([
      "Scheduled check c1 runs early: the CI of the default branch failed at its command",
    ]);
  });

  test("leaves the checks of another repository alone", async () => {
    const { watch, requests } = setUp({
      checks: [check("c1"), check("c2", { repository: "acme/api" })],
      answers: { "acme/web": ci() },
    });

    await watch();

    expect(requests.map(([id]) => id)).toEqual(["c2"]);
  });
});

describe("a CI that says nothing about a check", () => {
  test.each<[string, GithubAnswer<DefaultBranchCi | null>]>([
    ["no failed step", ci()],
    ["a failed step of another command", ci("Run bun run e2e")],
    ["no default branch", { ok: true, value: null }],
  ])("asks for nothing with %s", async (_case, answer) => {
    const { watch, requests } = setUp({ answers: { "acme/web": answer } });

    await watch();

    expect(requests).toEqual([]);
  });

  test("leaves a check of another command alone", async () => {
    const { watch, requests } = setUp({
      checks: [
        check("c1"),
        check("c2", { approvedCommand: "bun tools/research.ts" }),
      ],
    });

    await watch();

    expect(requests.map(([id]) => id)).toEqual(["c1"]);
  });
});

describe("a check that cannot run now", () => {
  test.each<[string, Options]>([
    ["there is no check", { checks: [] }],
    ["its former item is open", { open: ["check-c1"] }],
    ["it runs now", { checks: [check("c1", { attemptId: "a1" })] }],
    ["it is asked for", { checks: [check("c1", { requestedAt: NOW })] }],
    [
      "its command waits for the user",
      {
        checks: [
          check("c1", { block: { reason: "command_changed", since: NOW } }),
        ],
      },
    ],
    [
      "its config file is broken",
      {
        checks: [
          check("c1", { block: { reason: "config_invalid", since: NOW } }),
        ],
      },
    ],
  ])("is not a reason to ask GitHub when %s", async (_case, options) => {
    const { watch, reads } = setUp(options);

    await watch();

    expect(reads).toEqual([]);
  });

  test.each(["cannot_run", "unverified"] as const)(
    "is still asked for when the last round ended with %s",
    async (reason) => {
      const { watch, requests } = setUp({
        checks: [check("c1", { block: { reason, since: NOW } })],
      });

      await watch();

      expect(requests).toHaveLength(1);
    },
  );
});

describe("the questions to GitHub", () => {
  const TWO = [check("c1"), check("c2", { repository: "acme/api" })];

  test("are one for each repository", async () => {
    const { watch, reads } = setUp({ checks: [...TWO, check("c3")] });

    await watch();

    expect(reads).toEqual(["acme/web", "acme/api"]);
  });

  test("go on with the next repository when one cannot be read", async () => {
    const { watch, reads } = setUp({
      checks: TWO,
      answers: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();

    expect(reads).toEqual(["acme/web", "acme/api"]);
  });

  test("end when no repository can be read", async () => {
    const { watch, reads } = setUp({
      checks: TWO,
      answers: { "acme/web": { ok: false, failure: "gh_rate_limited" } },
    });

    await watch();

    expect(reads).toEqual(["acme/web"]);
  });

  test("log a failure once while it lasts", async () => {
    const { watch, logs } = setUp({
      answers: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();
    await watch();

    expect(logs).toEqual([
      "Could not read the CI of the default branch of acme/web (gh_timeout)",
    ]);
  });

  test("log a failure again when it comes back", async () => {
    const { watch, logs, answer } = setUp({
      answers: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();
    answer("acme/web", ci());
    await watch();
    answer("acme/web", { ok: false, failure: "gh_timeout" });
    await watch();

    expect(logs).toHaveLength(2);
  });
});

describe("a server that stops", () => {
  test("asks GitHub nothing", async () => {
    const { watch, reads } = setUp({ stopped: true });

    await watch();

    expect(reads).toEqual([]);
  });

  test("writes nothing after the answer", async () => {
    const { watch, requests } = setUp({ stopped: "after_read" });

    await watch();

    expect(requests).toEqual([]);
  });
});

test("an exception goes to onError and ends the round", async () => {
  const { watch, errors } = setUp({ fails: true });

  await watch();

  expect(errors).toEqual([new Error("broken row")]);
});
