// 読み出しの並び。本物と偽物に、同じ並びを流す。
// 読み出しを足したら、ここにも足す。足し忘れた問い合わせは、報告の「送らなかった問い合わせ」に出る。

import { z } from "zod";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GithubJobLog } from "@/server/application/ports/github-review-pull-requests";
import { CI_CHECKS_WITHOUT_JOBS_QUERY } from "@/server/infrastructure/gh/gh-ci-jobs";
import { COMMENT_BODY_QUERY } from "@/server/infrastructure/gh/gh-issues";
import { HEAD_CHECKS_WITHOUT_JOBS_QUERY } from "@/server/infrastructure/gh/gh-review-pull-requests";

import type { ReadAdapters } from "./adapters";
import { JOB_LOG_SHAPE_PROBLEMS } from "./report";
import type { ReadRunner } from "./run-reads";

// `commentWithFiles` が読む欄。アダプターのスキーマ(`gh-pull-requests.ts` の `commentsSchema`)の写しである。
const commentsSchema = z.object({
  comments: z.array(
    z.object({ body: z.string(), viewerDidAuthor: z.boolean() }),
  ),
});

/** 読む対象。 */
export type Picks = {
  /** `owner/name`。 */
  readonly repository: string;
  /** CI の設定と、書き込みの権限を読むリポジトリ。 */
  readonly adminRepository: string;
  /** 開いている PR。 */
  readonly pullRequest: number;
  /** その PR のブランチ。`findOpen` は、本番では実行が持つ値を渡す。 */
  readonly pullRequestBranch: string;
  /** マージ済みの PR。 */
  readonly mergedPullRequest: number;
  readonly issue: number;
  /** ログを読む、終わった GitHub Actions のジョブ。 */
  readonly job: number;
  /** 開いている PR に付いたラベル。 */
  readonly pullRequestLabel: string;
  /** 開いている Issue に付いたラベル。 */
  readonly issueLabel: string;
  /** チェックを読むコミット。 */
  readonly commits: readonly string[];
  /**
   * 偽の gh が答えない読み出しを流さない。エージェントの読み出し(`gh-reader`)、`findOpen`、`pr view --json body` と `--json comments` である。
   * `pr view` は、頼んだ項目に関わらず状態を答えるので、流すと形が違う。
   */
  readonly onlyServedByFake: boolean;
};

/**
 * 読み出しの答えから、読めなかった理由を返す。
 *
 * @param answer アダプターの答え。
 * @returns 理由。読めたら undefined。
 */
export function answered(answer: GithubAnswer<unknown>): string | undefined {
  if (!answer.ok) return answer.failure;
  return answer.value === null ? "answered null" : undefined;
}

// ステップが読めないと、アダプターは空にして、ログ全体から選ぶ。時刻のある行がないと、ステップの行を切り出せない。どちらも、答えの形の違いなので、ここで知らせる。
function jobLogProblem(
  answer: GithubAnswer<GithubJobLog | null>,
): string | undefined {
  const log = valueOf(answer);
  if (!log) return answered(answer);
  if (log.steps.length === 0) return JOB_LOG_SHAPE_PROBLEMS.noSteps;
  return /^\uFEFF?\d{4}-\d{2}-\d{2}T[\d:.]+Z /m.test(log.text)
    ? undefined
    : JOB_LOG_SHAPE_PROBLEMS.noTimes;
}

/**
 * 読めなければ値を返さない読み出しから、読めなかった理由を返す。
 *
 * @param value 読んだ値。
 * @returns 理由。読めたら undefined。
 */
export function present(value: unknown): string | undefined {
  return value === undefined || value === null ? "no value" : undefined;
}

function valueOf<T>(answer: GithubAnswer<T> | undefined): T | undefined {
  return answer?.ok === true ? answer.value : undefined;
}

/**
 * すべての読み出しを流す。
 *
 * @param gh 読む操作だけを持つアダプター。
 * @param picks 読む対象。
 * @param runner 結果を控える道具。
 */
export async function runPlan(
  gh: ReadAdapters,
  picks: Picks,
  runner: ReadRunner,
): Promise<void> {
  const { read } = runner;
  const { repository, adminRepository, pullRequest, issue } = picks;

  await read(
    "login.check",
    () => gh.login.check(),
    (ok) => (ok ? undefined : "not logged in"),
  );
  await read(
    "repositories.listViewerRepositories",
    () => gh.repositories.listViewerRepositories(),
    answered,
  );
  const found = valueOf(
    await read(
      "repositories.findByName",
      () => gh.repositories.findByName(repository),
      answered,
    ),
  )?.repository;
  if (found) {
    await read(
      "repositories.findById",
      () => gh.repositories.findById(found.githubId),
      answered,
    );
  }
  await read(
    "ciExposure.read",
    () => gh.ciExposure.read(adminRepository),
    answered,
  );

  if (!picks.onlyServedByFake) {
    await read(
      "reader.listPullRequests",
      () => gh.reader.listPullRequests(repository, { state: "all", limit: 30 }),
      answered,
    );
    await read(
      "reader.readPullRequest",
      () => gh.reader.readPullRequest(repository, pullRequest),
      answered,
    );
    await read(
      "reader.readPullRequestDiff",
      () => gh.reader.readPullRequestDiff(repository, pullRequest),
      answered,
    );
    await read(
      "reader.listIssues",
      () => gh.reader.listIssues(repository, { state: "all", limit: 30 }),
      answered,
    );
    await read(
      "reader.readIssue",
      () => gh.reader.readIssue(repository, issue),
      answered,
    );
  }

  const prHead = valueOf(
    await read(
      "comments.readPullRequestHead",
      () => gh.comments.readPullRequestHead(repository, pullRequest),
      answered,
    ),
  );
  const prId = prHead?.id;
  const marks = valueOf(
    await read(
      "comments.readPullRequest",
      () => gh.comments.readPullRequest(repository, pullRequest),
      answered,
    ),
  )?.comments;
  // 種類ごとに1つずつ読む。
  const wanted = [
    ...new Map((marks ?? []).map((mark) => [mark.kind, mark])).values(),
  ];
  if (wanted.length > 0) {
    await read(
      "comments.readContents",
      () => gh.comments.readContents(wanted),
      answered,
    );
  }

  const labeled = valueOf(
    await read(
      "issues.readLabeledIssues",
      () => gh.issues.readLabeledIssues(repository, picks.issueLabel),
      answered,
    ),
  )?.issues;
  const issueIds = (labeled ?? []).slice(0, 10).map((one) => one.id);
  if (issueIds.length > 0) {
    await read(
      "issues.readIssueStates",
      () => gh.issues.readIssueStates(issueIds),
      answered,
    );
    await read(
      "issues.readIssueChanges",
      () =>
        gh.issues.readIssueChanges(
          issueIds.map((id) => ({ id, since: new Date(0) })),
        ),
      answered,
    );
  }

  await read(
    "reviewPullRequests.readLabeledPullRequests",
    () =>
      gh.reviewPullRequests.readLabeledPullRequests(
        repository,
        picks.pullRequestLabel,
      ),
    answered,
  );
  let head: { base: string | null; sha: string } | undefined;
  if (prId !== undefined) {
    await read(
      "reviewPullRequests.readPullRequestStates",
      () => gh.reviewPullRequests.readPullRequestStates([prId]),
      answered,
    );
    const snapshot = valueOf(
      await read(
        "reviewPullRequests.readPullRequest",
        () => gh.reviewPullRequests.readPullRequest(prId),
        answered,
      ),
    );
    if (snapshot) {
      head = { base: snapshot.baseRefName, sha: snapshot.headSha };
    }
    await read(
      "reviewPullRequests.readHeadChecks",
      () => gh.reviewPullRequests.readHeadChecks(prId),
      answered,
    );
    // アダプターは、ジョブの欄を権限で断られたときだけ送るので、形を見るために直に流す。
    await read(
      "HEAD_CHECKS_WITHOUT_JOBS_QUERY (no schema: sent directly)",
      () =>
        gh.direct([
          "api",
          "graphql",
          "-f",
          `query=${HEAD_CHECKS_WITHOUT_JOBS_QUERY}`,
          "-f",
          `id=${prId}`,
        ]),
      exitedWell,
    );
  }
  await read(
    "ciJobs.readHeadChecks",
    () => gh.ciJobs.readHeadChecks(repository, pullRequest),
    answered,
  );
  // 上と同じく、ジョブの欄を断られたときだけ送るので、直に流す。
  await read(
    "CI_CHECKS_WITHOUT_JOBS_QUERY (no schema: sent directly)",
    () =>
      gh.direct([
        "api",
        "graphql",
        "-f",
        `query=${CI_CHECKS_WITHOUT_JOBS_QUERY}`,
        "-f",
        `owner=${repository.split("/", 1)[0] ?? ""}`,
        "-f",
        `name=${repository.slice(repository.indexOf("/") + 1)}`,
        "-F",
        `number=${pullRequest}`,
      ]),
    exitedWell,
  );
  await read(
    "reviewPullRequests.readJobLog",
    () => gh.reviewPullRequests.readJobLog(repository, picks.job),
    jobLogProblem,
  );

  const login = valueOf(
    await read(
      "reviews.readViewerLogin",
      () => gh.reviews.readViewerLogin(),
      answered,
    ),
  );
  const own =
    prId !== undefined && login !== undefined
      ? valueOf(
          await read(
            "reviews.readViewerReviews",
            () => gh.reviews.readViewerReviews(prId, login),
            answered,
          ),
        )
      : undefined;
  await read(
    "reviews.readDiff",
    () => gh.reviews.readDiff(repository, pullRequest),
    answered,
  );
  if (head?.base) {
    const { base, sha } = head;
    await read(
      "reviews.readDiffAt",
      () => gh.reviews.readDiffAt(repository, base, sha),
      answered,
    );
  }
  // 偽の gh は、コメントの印にレビューを出さないので、自分のレビューからも探す。
  const reviewId =
    marks?.find((mark) => mark.kind === "review")?.databaseId ??
    own?.reviews[0]?.databaseId;
  if (reviewId !== undefined) {
    await read(
      "reviews.readReviewComments",
      () => gh.reviews.readReviewComments(repository, pullRequest, reviewId),
      answered,
    );
  }
  await read(
    "replies.readReplies",
    () => gh.replies.readReplies(repository, pullRequest),
    answered,
  );
  if (login !== undefined) {
    // 書き込みの権限がないリポジトリでは、GitHub が断り、null が正しい答えである。
    await read(
      "replies.readRole",
      () => gh.replies.readRole(adminRepository, login),
      (answer) => (answer.ok ? undefined : answer.failure),
    );
  }

  await read(
    "mergeChecks.readMergeCheckStates",
    () => gh.mergeChecks.readMergeCheckStates(repository, picks.commits),
    answered,
  );
  await read(
    "mergeChecks.readDefaultBranchCi",
    () => gh.mergeChecks.readDefaultBranchCi(repository),
    answered,
  );
  const [commit] = picks.commits;
  if (commit !== undefined) {
    await read(
      "mergeChecks.readDefaultBranchHead",
      () => gh.mergeChecks.readDefaultBranchHead(repository, commit),
      answered,
    );
  }

  for (const number of [pullRequest, picks.mergedPullRequest]) {
    await read(
      `pullRequests.state (${number === pullRequest ? "open" : "merged"})`,
      () => gh.pullRequests.state(repository, number),
      present,
    );
  }
  await read(
    "pullRequests.states",
    () =>
      gh.pullRequests.states(repository, [
        pullRequest,
        picks.mergedPullRequest,
      ]),
    (answer) => (answer.states.size === 2 ? undefined : "a state is missing"),
  );
  if (prHead && !picks.onlyServedByFake) {
    await read(
      "pullRequests.findOpen",
      () =>
        gh.pullRequests.findOpen(
          repository,
          picks.pullRequestBranch,
          prHead.headSha,
        ),
      present,
    );
  }

  // `rewriteBody` は本文を、`commentWithFiles` はコメントを読んでから書くので、呼ばずに、読む呼び出しだけを流す。
  if (!picks.onlyServedByFake) {
    await read(
      "pr view --json body (no schema: the read part of rewriteBody)",
      () =>
        gh.direct([
          "pr",
          "view",
          String(pullRequest),
          "-R",
          repository,
          "--json",
          "body",
        ]),
      exitedWell,
    );
    await read(
      "pr view --json comments (the read part of commentWithFiles)",
      () =>
        gh.direct([
          "pr",
          "view",
          String(pullRequest),
          "-R",
          repository,
          "--json",
          "comments",
        ]),
      commentsProblem,
    );
  }
  // アダプターは、自分が書いたコメントがあるときだけ本文を読むので、形を見るために直に流す。
  const comment = marks?.find((mark) => mark.kind === "issue_comment");
  if (comment !== undefined) {
    await read(
      "COMMENT_BODY_QUERY (no schema: sent directly)",
      () =>
        gh.direct([
          "api",
          "graphql",
          "-f",
          `query=${COMMENT_BODY_QUERY}`,
          "-f",
          `ids[]=${comment.id}`,
        ]),
      exitedWell,
    );
  }
}

function exitedWell(
  result: Awaited<ReturnType<ReadAdapters["direct"]>>,
): string | undefined {
  if (typeof result === "string") return `gh was ${result}`;
  return result.exitCode === 0
    ? undefined
    : `gh exited with ${result.exitCode}`;
}

/**
 * `gh pr view --json comments` の答えから、`commentWithFiles` が読めない理由を返す。
 *
 * @param result gh の答え。
 * @returns 理由。読めたら undefined。コメントのない PR では、コメントの欄の形は確かめられない。
 */
export function commentsProblem(
  result: Awaited<ReturnType<ReadAdapters["direct"]>>,
): string | undefined {
  const failed = exitedWell(result);
  if (failed !== undefined || typeof result === "string") return failed;
  try {
    return commentsSchema.safeParse(JSON.parse(result.stdout)).success
      ? undefined
      : "the comments have another shape";
  } catch {
    return "the comments are not JSON";
  }
}
