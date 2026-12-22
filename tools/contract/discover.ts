// 本物の GitHub で、読む対象を実行の時に選ぶ。データの多い PR と Issue を選ぶと、形を多く比べられる。

import type { ReadAdapters } from "./adapters";
import type { Picks } from "./plan";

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
  gh: ReadAdapters,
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

async function commentedIssue(
  gh: ReadAdapters,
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
 * @param gh 読む操作だけを持つアダプター。
 * @param wanted 引数で決めた対象。
 * @returns 読む対象。
 * @throws 対象を選べないとき。
 */
export async function discoverPicks(
  gh: ReadAdapters,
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
    pullRequestLabel,
    issueLabel,
    commits: [mergeCommit],
    onlyServedByFake: false,
  };
}
