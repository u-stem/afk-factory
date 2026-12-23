import { describe, expect, test } from "bun:test";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GithubJobLog } from "@/server/application/ports/github-review-pull-requests";
import type { FailedCheckLog, ReviewCi } from "@/server/application/review-ci";
import { collectFailedJobLogs } from "@/server/application/run-work-item-review-ci-logs";
import {
  CI_JOB_LOG_COUNT_MAX,
  CI_JOB_LOG_LINE_MAX,
  CI_JOB_LOG_MAX,
  CI_JOB_LOG_MIN,
  CI_JOB_LOGS_TOTAL_MAX,
} from "@/server/domain/ci-job-log";
import type { CommitCheck } from "@/server/domain/commit-checks";

const REPOSITORY = "acme/blog";

function at(minute: number): Date {
  return new Date(Date.UTC(2026, 11, 9, 0, minute));
}

// 失敗したジョブ。同じ実行の中で、`from` 分に始まり、`to` 分に終わる。
function failed(id: number, from = 0, to = 10): CommitCheck {
  return {
    name: `job-${id}`,
    outcome: "failure",
    job: { id, runId: 1, startedAt: at(from), completedAt: at(to) },
  };
}

function reported(checks: readonly CommitCheck[]): ReviewCi {
  return { kind: "reported", running: false, checks, omitted: 0 };
}

function logOf(text: string): GithubAnswer<GithubJobLog | null> {
  return { ok: true, value: { steps: [], text } };
}

const LONG = "a line of the output\n".repeat(2000);

async function collect(
  ci: ReviewCi,
  answers: Readonly<Record<number, GithubAnswer<GithubJobLog | null>>> = {},
) {
  const calls: [string, number][] = [];
  const result = await collectFailedJobLogs(
    {
      readJobLog: async (repository, jobId) => {
        calls.push([repository, jobId]);
        return answers[jobId] ?? logOf(`log of ${jobId}`);
      },
    },
    REPOSITORY,
    ci,
  );
  const logs: readonly FailedCheckLog[] =
    (result.kind === "reported" ? result.logs : undefined) ?? [];
  return { result, logs, calls };
}

function lengthOf(log: FailedCheckLog | undefined): number {
  return log?.kind === "read" ? Array.from(log.text).length : 0;
}

describe("collectFailedJobLogs", () => {
  test.each<[string, ReviewCi]>([
    ["no check is reported", { kind: "none" }],
    ["the checks cannot be handed", { kind: "unavailable" }],
    [
      "no check failed",
      reported([
        { ...failed(1), outcome: "success" },
        { ...failed(2), outcome: "cancelled" },
      ]),
    ],
  ])("reads nothing and changes nothing when %s", async (_case, ci) => {
    const { result, calls } = await collect(ci);

    expect([result, calls]).toEqual([ci, []]);
    expect(result).toBe(ci);
  });

  test("reads the logs of the failed jobs only", async () => {
    const { logs, calls } = await collect(
      reported([{ ...failed(1), outcome: "success" }, failed(2)]),
    );

    expect({ logs, calls }).toEqual({
      logs: [
        {
          kind: "read",
          name: "job-2",
          steps: [],
          text: "log of 2",
          cut: false,
          clipped: false,
        },
      ],
      calls: [[REPOSITORY, 2]],
    });
  });

  test("hands the lines and the name of the failed step", async () => {
    const { logs } = await collect(reported([failed(1)]), {
      1: {
        ok: true,
        value: {
          steps: [
            {
              name: "Test",
              conclusion: "failure",
              startedAt: at(1),
              completedAt: at(2),
            },
          ],
          text: "2026-12-09T00:00:00.0Z install\n2026-12-09T00:01:30.0Z broken",
        },
      },
    });

    expect(logs).toEqual([
      {
        kind: "read",
        name: "job-1",
        steps: ["Test"],
        text: "broken",
        cut: false,
        clipped: false,
      },
    ]);
  });

  test("tells why a log is missing, and hands the others", async () => {
    const { logs } = await collect(
      reported([
        { name: "ci/legacy", outcome: "error" },
        failed(1),
        failed(2),
        failed(3),
        failed(4),
      ]),
      {
        1: { ok: true, value: null },
        2: { ok: false, failure: "gh_timeout" },
        3: logOf("\n"),
      },
    );

    expect(
      logs.map((log) => [log.name, log.kind === "read" ? "read" : log.reason]),
    ).toEqual([
      ["ci/legacy", "not_actions"],
      ["job-1", "refused"],
      ["job-2", "failed"],
      ["job-3", "empty"],
      ["job-4", "read"],
    ]);
  });

  test("does not say that a check is no job when GitHub refused to tell its job", async () => {
    const { logs, calls } = await collect(
      reported([
        { name: "e2e", outcome: "failure", jobRefused: true },
        { name: "ci/legacy", outcome: "error" },
      ]),
    );

    expect({ logs, calls }).toEqual({
      logs: [
        { kind: "unread", name: "e2e", reason: "refused" },
        { kind: "unread", name: "ci/legacy", reason: "not_actions" },
      ],
      calls: [],
    });
  });

  test("hands the log of one later job when what is left is too small for two", async () => {
    const { logs } = await collect(
      reported([
        ...[1, 2, 3].map((id) => failed(id)),
        failed(4, 10, 11),
        failed(5, 10, 11),
      ]),
      {
        1: logOf(LONG),
        2: logOf(LONG),
        // 後続に、1,000字より多く、2,000字より少ない枠を残す。
        3: logOf(LONG.slice(0, CI_JOB_LOG_MAX - CI_JOB_LOG_MIN * 1.5)),
        4: logOf(LONG),
        5: logOf(LONG),
      },
    );

    expect(logs.slice(3)).toEqual([
      expect.objectContaining({ kind: "read", name: "job-4", cut: true }),
      { kind: "unread", name: "job-5", reason: "limit" },
    ]);
  });

  test("says that a log was cut to the limit of one job", async () => {
    const { logs } = await collect(reported([failed(1)]), { 1: logOf(LONG) });

    expect(logs[0]).toMatchObject({ kind: "read", cut: true, clipped: false });
    expect(lengthOf(logs[0])).toBeLessThanOrEqual(CI_JOB_LOG_MAX);
  });

  test("does not say that lines were left out when only a long line was cut", async () => {
    const { logs } = await collect(reported([failed(1)]), {
      1: logOf("x".repeat(CI_JOB_LOG_LINE_MAX + 1)),
    });

    expect(logs[0]).toMatchObject({ kind: "read", cut: false, clipped: true });
  });

  test("keeps the logs of all the jobs within the total", async () => {
    const ids = [1, 2, 3, 4, 5];
    const { logs } = await collect(
      reported(ids.map((id) => failed(id))),
      Object.fromEntries(ids.map((id) => [id, logOf(LONG)])),
    );

    expect(logs.map((log) => log.kind)).toEqual(ids.map(() => "read"));
    expect(
      logs.reduce((total, log) => total + lengthOf(log), 0),
    ).toBeLessThanOrEqual(CI_JOB_LOGS_TOTAL_MAX);
  });

  test("reads at most the limit of jobs, and leaves the later ones out first", async () => {
    const ids = Array.from({ length: CI_JOB_LOG_COUNT_MAX }, (_, i) => i + 2);
    const { logs, calls } = await collect(
      reported([failed(1, 10, 11), ...ids.map((id) => failed(id))]),
    );

    expect(calls.map(([, id]) => id)).toEqual(ids);
    expect(logs[0]).toEqual({ kind: "unread", name: "job-1", reason: "limit" });
  });

  test("gives the same log to the failed jobs with and without a job that sums them up", async () => {
    const ids = [1, 2, 3, 4];
    const answers = Object.fromEntries(
      [...ids, 5].map((id) => [id, logOf(LONG)]),
    );
    const jobs = ids.map((id) => failed(id));

    const alone = await collect(reported(jobs), answers);
    const summed = await collect(
      reported([failed(5, 10, 11), ...jobs]),
      answers,
    );

    expect(summed.logs).toEqual([
      { kind: "unread", name: "job-5", reason: "limit" },
      ...alone.logs,
    ]);
  });
});
