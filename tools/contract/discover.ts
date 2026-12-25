// 本物の GitHub で、読む対象を実行の時に選ぶ。データの多い PR と Issue を選ぶと、形を多く比べられる。

import type { ReadAdapters } from "./adapters";
import { answered, type Picks, present } from "./plan";
import type { ReadRunner } from "./run-reads";

/** 対象を選ぶのに使う読み出し。 */
type DiscoverReads = {
  readonly comments: Pick<
    ReadAdapters["comments"],
    "readPullRequest" | "readPullRequestHead"
  >;
  readonly reviewPullRequests: Pick<
    ReadAdapters["reviewPullRequests"],
    "readHeadChecks"
  >;
  readonly reader: Pick<
    ReadAdapters["reader"],
    "listPullRequests" | "listIssues" | "readIssue" | "readPullRequestContent"
  >;
  readonly pullRequests: Pick<ReadAdapters["pullRequests"], "state">;
};

/**
 * 対象を選ぶ読み出しを、1つずつ控えるものにする。対象を選べなかったときに、答えの形の誤りのためかを見分けるためである。
 *
 * 読み出しの名前は、`runPlan` と同じにする。同じ誤りが、どちらの段で見つかっても、同じ問題として出るようにするためである。
 *
 * @param gh 読む操作だけを持つアダプター。
 * @param runner 結果を控える道具。
 */
export function recordedReads(
  gh: ReadAdapters,
  runner: Pick<ReadRunner, "read">,
): DiscoverReads {
  const record = async <T>(
    name: string,
    run: () => Promise<T>,
    problem: (value: T) => string | undefined,
  ): Promise<T> => {
    const value = await runner.read(name, run, problem);
    if (value === undefined) throw new Error(`could not read ${name}`);
    return value;
  };
  const { comments, reviewPullRequests, reader, pullRequests } = gh;
  return {
    comments: {
      readPullRequest: (...args) =>
        record(
          "comments.readPullRequest",
          () => comments.readPullRequest(...args),
          answered,
        ),
      readPullRequestHead: (...args) =>
        record(
          "comments.readPullRequestHead",
          () => comments.readPullRequestHead(...args),
          answered,
        ),
    },
    reviewPullRequests: {
      readHeadChecks: (...args) =>
        record(
          "reviewPullRequests.readHeadChecks",
          () => reviewPullRequests.readHeadChecks(...args),
          answered,
        ),
    },
    reader: {
      listPullRequests: (...args) =>
        record(
          "reader.listPullRequests",
          () => reader.listPullRequests(...args),
          answered,
        ),
      listIssues: (...args) =>
        record("reader.listIssues", () => reader.listIssues(...args), answered),
      readIssue: (...args) =>
        record("reader.readIssue", () => reader.readIssue(...args), answered),
      readPullRequestContent: (...args) =>
        record(
          "reader.readPullRequestContent",
          () => reader.readPullRequestContent(...args),
          answered,
        ),
    },
    pullRequests: {
      state: (...args) =>
        record(
          "pullRequests.state (merged)",
          () => pullRequests.state(...args),
          present,
        ),
    },
  };
}

/** 引数で決めた対象。省いたものは、実行の時に選ぶ。 */
export type Wanted = {
  readonly repository: string;
  readonly adminRepository: string | undefined;
  readonly pullRequest: number | undefined;
  readonly issue: number | undefined;
};

// 候補を、多くても何件読んで選ぶか。
const CANDIDATES = 8;

// ラベルの問い合わせに渡せる名前の形(アダプターと同じ)。
const LABEL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;

function labelOf(
  items: readonly { readonly labels: readonly string[] }[],
): string | undefined {
  return items
    .flatMap((item) => item.labels)
    .find((label) => LABEL_NAME.test(label));
}

// 3種類のコメントが揃う PR を選ぶ。揃わなければ、種類の多いもの。
async function richestPullRequest(
  gh: Pick<DiscoverReads, "comments">,
  repository: string,
  numbers: readonly number[],
): Promise<number | undefined> {
  let best: { number: number; kinds: number } | undefined;
  for (const number of numbers.slice(0, CANDIDATES)) {
    const read = await gh.comments.readPullRequest(repository, number);
    if (!read.ok || read.value === null) continue;
    const kinds = new Set(read.value.comments.map((comment) => comment.kind))
      .size;
    if (best === undefined || kinds > best.kinds) best = { number, kinds };
    if (kinds === 3) break;
  }
  return best?.number;
}

// ログの期限(既定は90日)が切れていないと見なせる長さ。
const LOG_LIFE_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * ログを読むジョブを選ぶ。
 *
 * 失敗のログの形を確かめたいので、失敗したジョブを先に探す。なければ、終わって通ったジョブにする。
 * 飛ばされたジョブはログを持たないので、選ばない。
 *
 * @param gh PR の先頭とチェックを読むアダプター。
 * @param repository `owner/name`。
 * @param numbers PR の番号。先のものから探し、重なりと undefined は飛ばす。
 * @returns ジョブの ID。
 * @throws どの PR にもないとき。
 */
export async function jobToRead(
  gh: Pick<DiscoverReads, "reviewPullRequests"> & {
    readonly comments: Pick<DiscoverReads["comments"], "readPullRequestHead">;
  },
  repository: string,
  numbers: readonly (number | undefined)[],
): Promise<number> {
  const oldest = Date.now() - LOG_LIFE_MS;
  let passed: number | undefined;
  const candidates = [...new Set(numbers)].filter(
    (number) => number !== undefined,
  );
  for (const number of candidates.slice(0, CANDIDATES)) {
    const head = await gh.comments.readPullRequestHead(repository, number);
    if (!head.ok || head.value === null) continue;
    const read = await gh.reviewPullRequests.readHeadChecks(head.value.id);
    const checks = (read.ok ? read.value?.checks : undefined) ?? [];
    const readable = checks.filter(
      ({ job }) => (job?.completedAt?.getTime() ?? 0) > oldest,
    );
    const failed = readable.find(({ outcome }) => outcome === "failure");
    if (failed?.job !== undefined) return failed.job.id;
    passed ??= readable.find(({ outcome }) => outcome === "success")?.job?.id;
  }
  if (passed === undefined) {
    throw new Error(`${repository} has no finished job whose log can be read`);
  }
  return passed;
}

async function commentedIssue(
  gh: Pick<DiscoverReads, "reader">,
  repository: string,
  numbers: readonly number[],
): Promise<number | undefined> {
  for (const number of numbers.slice(0, CANDIDATES)) {
    const read = await gh.reader.readIssue(repository, number);
    if (read.ok && (read.value?.value.comments.length ?? 0) > 0) return number;
  }
  return numbers[0];
}

/**
 * 読む対象を決める。
 *
 * @param gh 対象を選ぶのに使う読み出し。
 * @param wanted 引数で決めた対象。
 * @returns 読む対象。
 * @throws 対象を選べないとき。
 */
export async function discoverPicks(
  gh: DiscoverReads,
  wanted: Wanted,
): Promise<Picks> {
  const { repository } = wanted;
  const list = async <T>(
    what: string,
    read: Promise<{ ok: true; value: { value: T } } | { ok: false }>,
  ): Promise<T> => {
    const answer = await read;
    if (!answer.ok) throw new Error(`could not list the ${what}`);
    return answer.value.value;
  };
  const open = await list(
    "open pull requests",
    gh.reader.listPullRequests(repository, { state: "open", limit: 30 }),
  );
  const merged = await list(
    "merged pull requests",
    gh.reader.listPullRequests(repository, { state: "merged", limit: 5 }),
  );
  const issues = await list(
    "open issues",
    gh.reader.listIssues(repository, { state: "open", limit: 30 }),
  );

  // `findOpen` は、同じリポジトリのブランチの PR だけを返すので、そちらを先に試す。
  const candidates = [
    ...open.filter((pr) => !pr.isCrossRepository),
    ...open.filter((pr) => pr.isCrossRepository),
  ].map((pr) => pr.number);
  const pullRequest =
    wanted.pullRequest ??
    (await richestPullRequest(gh, repository, candidates));
  const issue =
    wanted.issue ??
    (await commentedIssue(
      gh,
      repository,
      issues.map((one) => one.number),
    ));
  const mergedPullRequest = merged[0]?.number;
  const job = await jobToRead(gh, repository, [
    pullRequest,
    ...candidates,
    ...merged.map((one) => one.number),
  ]);
  const chosen = issues.filter((one) => one.number === issue);
  const issueLabel = labelOf(chosen) ?? labelOf(issues);
  const pullRequestLabel = labelOf(open);
  if (
    pullRequest === undefined ||
    mergedPullRequest === undefined ||
    issue === undefined ||
    issueLabel === undefined ||
    pullRequestLabel === undefined
  ) {
    throw new Error(
      `${repository} has no open pull request, merged pull request, issue or label to read`,
    );
  }
  const pullRequestBranch =
    open.find((pr) => pr.number === pullRequest)?.head ??
    (await gh.reader
      .readPullRequestContent(repository, pullRequest)
      .then((read) => (read.ok ? read.value?.head : undefined)));
  if (pullRequestBranch === undefined) {
    throw new Error("could not read the branch of the pull request");
  }
  const state = await gh.pullRequests.state(repository, mergedPullRequest);
  const mergeCommit =
    state?.state === "merged" ? state.mergeCommitSha : undefined;
  if (mergeCommit === undefined) {
    throw new Error(
      "could not read the merge commit of the merged pull request",
    );
  }
  return {
    repository,
    adminRepository: wanted.adminRepository ?? repository,
    pullRequest,
    pullRequestBranch,
    mergedPullRequest,
    issue,
    job,
    pullRequestLabel,
    issueLabel,
    commits: [mergeCommit],
    onlyServedByFake: false,
  };
}
