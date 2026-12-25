import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  CI_CHECKS_QUERY,
  CI_CHECKS_WITHOUT_JOBS_QUERY,
  createGhCiJobs,
} from "@/server/infrastructure/gh/gh-ci-jobs";

const HEAD = "a".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-ci-jobs-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 呼ばれた順に、答えを1つずつ出す偽の gh で、チェックを読む。
function jobsWith(
  answers: readonly {
    readonly json: unknown;
    readonly exitCode?: number;
    readonly stderr?: string;
  }[],
  maxStdoutBytes = 1_000_000,
) {
  answers.forEach(({ json, exitCode, stderr }, index) => {
    writeFileSync(join(folder, `err-${index + 1}`), stderr ?? "");
    writeFileSync(join(folder, `out-${index + 1}`), JSON.stringify(json));
    writeFileSync(join(folder, `exit-${index + 1}`), String(exitCode ?? 0));
  });
  const command = join(folder, "gh");
  placeFakeCommand(
    command,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo "$n" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args-$n"',
      'cat "$dir/out-$n"',
      'cat "$dir/err-$n" >&2',
      'exit "$(cat "$dir/exit-$n")"',
    ].join("\n"),
  );
  return createGhCiJobs({ command, timeoutMs: 5000, maxStdoutBytes });
}

function readWith(...args: Parameters<typeof jobsWith>) {
  const jobs = jobsWith(...args);
  return (...args: Parameters<typeof jobs.readHeadChecks>) =>
    jobs.readHeadChecks(...args);
}

function argsOf(call: number): string[] {
  return readFileSync(join(folder, `args-${call}`), "utf8")
    .split("\0")
    .slice(0, -1);
}

const FAILED_RUN = {
  __typename: "CheckRun",
  name: "test",
  status: "COMPLETED",
  conclusion: "FAILURE",
  databaseId: 11,
  startedAt: "2026-12-01T00:00:00Z",
  completedAt: "2026-12-01T00:01:00Z",
  checkSuite: {
    conclusion: "FAILURE",
    app: { slug: "github-actions" },
    workflowRun: { databaseId: 5 },
  },
};

function pullRequest(nodes: readonly unknown[] | null) {
  return {
    json: {
      data: {
        repository: {
          pullRequest: {
            __typename: "PullRequest",
            id: "PR_1",
            state: "OPEN",
            commits: {
              nodes: [
                {
                  commit: {
                    oid: HEAD,
                    statusCheckRollup:
                      nodes === null
                        ? null
                        : {
                            state: "FAILURE",
                            contexts: { totalCount: nodes.length, nodes },
                          },
                  },
                },
              ],
            },
          },
        },
      },
    },
  };
}

const REFUSED = {
  exitCode: 1,
  json: {
    data: { repository: { pullRequest: null } },
    errors: [{ type: "FORBIDDEN" }],
  },
};

describe("readHeadChecks", () => {
  test("reads the checks with their jobs by the number", async () => {
    const read = readWith([
      pullRequest([
        FAILED_RUN,
        {
          ...FAILED_RUN,
          name: "summary",
          databaseId: 12,
          checkSuite: { ...FAILED_RUN.checkSuite, conclusion: "CANCELLED" },
        },
      ]),
    ]);

    const answer = await read("acme/web", 7);

    const job = {
      runId: 5,
      startedAt: new Date("2026-12-01T00:00:00Z"),
      completedAt: new Date("2026-12-01T00:01:00Z"),
    };
    expect(answer).toEqual({
      ok: true,
      value: {
        state: "open",
        headSha: HEAD,
        checks: [
          { name: "test", outcome: "failure", job: { id: 11, ...job } },
          // 取り消された実行の中の失敗は、取り消しである。
          { name: "summary", outcome: "cancelled", job: { id: 12, ...job } },
        ],
        omitted: 0,
        rollupPending: false,
      },
    });
    expect(argsOf(1)).toEqual([
      "api",
      "graphql",
      "-f",
      `query=${CI_CHECKS_QUERY}`,
      "-f",
      "owner=acme",
      "-f",
      "name=web",
      "-F",
      "number=7",
    ]);
  });

  test("reads a head without checks", async () => {
    const read = readWith([pullRequest(null)]);

    expect(await read("acme/web", 7)).toMatchObject({
      ok: true,
      value: { headSha: HEAD, checks: [] },
    });
  });

  test("reads again without the jobs when they are refused", async () => {
    const read = readWith([REFUSED, pullRequest([FAILED_RUN])]);

    const answer = await read("acme/web", 7);

    expect(answer).toMatchObject({
      ok: true,
      value: { checks: [{ name: "test", jobRefused: true }] },
    });
    expect(argsOf(2)).toContain(`query=${CI_CHECKS_WITHOUT_JOBS_QUERY}`);
  });

  test("fails when the checks are refused too", async () => {
    expect(await readWith([REFUSED, REFUSED])("acme/web", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("tells the rate limit", async () => {
    const read = readWith([
      { exitCode: 1, json: { errors: [{ type: "RATE_LIMITED" }] } },
    ]);

    expect(await read("acme/web", 7)).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test.each([
    ["the repository", { data: { repository: null } }],
    ["the pull request", { data: { repository: { pullRequest: null } } }],
  ])("answers null when it cannot find %s", async (_name, json) => {
    expect(await readWith([{ json }])("acme/web", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails for an answer in an unknown shape", async () => {
    expect(await readWith([{ json: { data: 1 } }])("acme/web", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test.each([
    ["acme", 7],
    ["acme/web", 0],
    ["acme/web", 1.5],
  ] as const)(
    "does not ask GitHub about %s #%d",
    async (repository, number) => {
      expect(await readWith([])(repository, number)).toEqual({
        ok: false,
        failure: "gh_unexpected",
      });
      expect(existsSync(join(folder, "count"))).toBe(false);
    },
  );
});

describe("rerunFailedJobs", () => {
  test("asks to rerun the failed jobs of the run", async () => {
    const jobs = jobsWith([{ json: {} }]);

    expect(await jobs.rerunFailedJobs("acme/web", 5)).toEqual({
      ok: true,
      value: true,
    });
    expect(argsOf(1)).toEqual([
      "api",
      "--method",
      "POST",
      "repos/acme/web/actions/runs/5/rerun-failed-jobs",
    ]);
  });

  test("tells that GitHub refused, and does not ask again", async () => {
    const jobs = jobsWith([
      {
        exitCode: 1,
        json: {},
        stderr:
          "gh: Resource not accessible by personal access token (HTTP 403)",
      },
    ]);

    expect(await jobs.rerunFailedJobs("acme/web", 5)).toEqual({
      ok: true,
      value: false,
    });
    expect(readFileSync(join(folder, "count"), "utf8").trim()).toBe("1");
  });

  test.each([
    ["gh: API rate limit exceeded (HTTP 403)", "gh_rate_limited"],
    ["gh: HTTP 502", "gh_network"],
  ] as const)("tells the failure of %s", async (stderr, failure) => {
    const jobs = jobsWith([{ exitCode: 1, json: {}, stderr }]);

    expect(await jobs.rerunFailedJobs("acme/web", 5)).toEqual({
      ok: false,
      failure,
    });
  });

  test("fails for an answer that is too large", async () => {
    const jobs = jobsWith([{ json: "x".repeat(200_000) }], 10);

    expect(await jobs.rerunFailedJobs("acme/web", 5)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test.each([
    ["acme", 5],
    ["acme/web", 0],
    ["acme/web", 1.5],
  ] as const)(
    "does not ask GitHub about %s and the run %d",
    async (repository, runId) => {
      const jobs = jobsWith([]);

      expect(await jobs.rerunFailedJobs(repository, runId)).toEqual({
        ok: false,
        failure: "gh_unexpected",
      });
      expect(existsSync(join(folder, "count"))).toBe(false);
    },
  );
});
