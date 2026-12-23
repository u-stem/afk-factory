import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import {
  type FailedCheckLog,
  hasFailedCheck,
  type ReviewCi,
} from "@/server/application/review-ci";
import {
  allotLogLengths,
  CI_JOB_LOG_COUNT_MAX,
  type FailedStepLog,
  failedStepLog,
  laterJobs,
  logLength,
  pickLogLines,
} from "@/server/domain/ci-job-log";
import {
  type CheckJob,
  type CommitCheck,
  isFailedOutcome,
} from "@/server/domain/commit-checks";

type LogReader = Pick<GithubReviewPullRequests, "readJobLog">;

// 失敗したジョブ1つ。`place` は、失敗したチェックの中での順番。
type FailedJob = {
  readonly name: string;
  readonly place: number;
  readonly job: CheckJob;
  readonly later: boolean;
};

type Unread = Extract<FailedCheckLog, { readonly kind: "unread" }>;

// 読んだログの、失敗したステップの行。読めなければ、その理由。
async function readFailedJob(
  github: LogReader,
  repository: string,
  { name, job }: FailedJob,
): Promise<FailedStepLog | Unread> {
  const answer = await github.readJobLog(repository, job.id);
  if (!answer.ok) return { kind: "unread", name, reason: "failed" };
  if (answer.value === null) return { kind: "unread", name, reason: "refused" };
  const log = failedStepLog(answer.value.text, answer.value.steps);
  return log.lines.length === 0
    ? { kind: "unread", name, reason: "empty" }
    : log;
}

// 失敗したジョブ。後続(ほかの失敗の後に始まったジョブ)を後ろに並べ、件数の上限を、後続でないジョブが先に取る。
function failedJobs(failed: readonly CommitCheck[]): readonly FailedJob[] {
  const jobs = failed.flatMap(({ name, job }, place) =>
    job === undefined ? [] : [{ name, place, job }],
  );
  const later = laterJobs(jobs.map(({ job }) => job));
  return jobs
    .map((one, index) => ({ ...one, later: later[index] === true }))
    .toSorted((a, b) => Number(a.later) - Number(b.later));
}

/**
 * CI の結果に、失敗したジョブのログを足す。
 *
 * 失敗したチェックがなければ、何も読まず、受けた値をそのまま返す。
 * 読めないログがあっても、例外は投げず、そのチェックに理由を付ける。ほかのジョブのログは、読めた分を足す。
 * ジョブどうしは、並べて読む。1つずつ待つと、gh の時間切れが、件数だけ重なるため。
 *
 * @param github ログを読む ports。
 * @param repository PR があるリポジトリの正式な表記(`owner/name`)。
 * @param ci レビューする先頭のコミットの CI の結果。
 * @returns 失敗したチェックがあれば、チェックの順のログ(`logs`)を足した結果。
 */
export async function collectFailedJobLogs(
  github: LogReader,
  repository: string,
  ci: ReviewCi,
): Promise<ReviewCi> {
  if (ci.kind !== "reported" || !hasFailedCheck(ci)) return ci;
  const failed = ci.checks.filter((check) => isFailedOutcome(check.outcome));
  const jobs = failedJobs(failed);
  const answers = await Promise.all(
    jobs.slice(0, CI_JOB_LOG_COUNT_MAX).map(async (one) => ({
      one,
      log: await readFailedJob(github, repository, one),
    })),
  );
  const logs = new Map<number, FailedCheckLog>(
    jobs.map(({ name, place }) => [
      place,
      { kind: "unread", name, reason: "limit" },
    ]),
  );
  const read = answers.flatMap(({ one, log }) => {
    if ("lines" in log) {
      return [{ one, log, length: logLength(log.lines), later: one.later }];
    }
    logs.set(one.place, log);
    return [];
  });
  for (const { job, share } of allotLogLengths(read)) {
    const { one, log } = job;
    // 枠を受け取れなかったログは、渡さない(初めに入れた `limit` のまま)。
    if (share === 0) continue;
    const { text, cut } = pickLogLines(log.lines, share);
    logs.set(one.place, {
      kind: "read",
      name: one.name,
      steps: log.steps,
      text,
      cut,
      clipped: log.clipped,
    });
  }
  return {
    ...ci,
    logs: failed.map(
      ({ name, jobRefused }, place) =>
        logs.get(place) ?? {
          kind: "unread",
          name,
          reason: jobRefused === true ? "refused" : "not_actions",
        },
    ),
  };
}
