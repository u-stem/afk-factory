import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RunStop } from "@/server/application/run-control";
import { RunFailure } from "@/server/application/run-work-item-context";

/** GitHub の答えを読む回数の上限。準備が既に読んだ1回目を含む。 */
export const CONFLICT_READS_MAX = 5;

/** GitHub の答えを読み直す間隔(ミリ秒)。 */
export const CONFLICT_READ_INTERVAL_MS = 3000;

// 「衝突している」が、続けてこの回数だけ返ったら、今の判断とみなす。
// GitHub の答えは、どの既定のブランチの先頭で計算したかを言わない。1回目の読み出しが、計算し直しのきっかけになることがあるので、1回では決めない。
const CONFLICTING_STREAK = 2;

/**
 * 手元で衝突なしに取り込めた PR を、GitHub がどう見ているか。
 *
 * - `stale`: 衝突していない。GitHub の前の値が古かっただけである
 * - `conflicting`: GitHub は、今の先頭についても、衝突していると答え続ける
 * - `unconfirmed`: 上限まで読んでも、決まらなかった
 */
export type GithubConflictView = "stale" | "conflicting" | "unconfirmed";

/**
 * 手元で衝突なしに取り込めた PR について、GitHub がまだ衝突していると判断しているかを、確かめ直す。
 *
 * 既定のブランチの先頭が、もう PR に入っていれば、GitHub に聞かずに `stale` にする。
 * 同じ先頭を2回取り込むことがなくなり、取り込みと push を繰り返し続けない。
 * GitHub の答えは、PR の先頭が `head` と同じときだけ数える。まだ計算していない答え、読めない答え、先頭の違う答えは、続いた数を0に戻す。
 *
 * @param deps ports と、待つ関数。
 * @param stop 止める合図。待つたびと、読むたびに確かめる。
 * @param input `head` は PR のブランチの先頭、`target` は既定のブランチの先頭。どちらも複製にあること。`first` は、呼ぶ側が既に読んだ、1回目の状態。
 * @returns GitHub の見方。
 * @throws git が失敗したときと、途中で PR が閉じたときは、`setup_failed` の `RunFailure`。
 */
export async function confirmGithubConflict(
  deps: {
    readonly git: Pick<GitWorkspace, "isAncestor">;
    readonly pullRequests: Pick<PullRequestHost, "state">;
    readonly wait: (milliseconds: number) => Promise<void>;
  },
  stop: Pick<RunStop, "check">,
  input: {
    readonly repository: string;
    readonly prNumber: number;
    readonly head: string;
    readonly target: string;
    readonly first: PullRequestStatus;
  },
): Promise<GithubConflictView> {
  const { repository, prNumber, head, target } = input;
  let contained: boolean;
  try {
    contained = await deps.git.isAncestor(repository, target, head);
  } catch (error) {
    stop.check();
    throw new RunFailure(
      "setup_failed",
      `could not find whether the pull request already has the tip of the default branch: ${String(error)}`,
      { cause: error },
    );
  }
  stop.check();
  if (contained) return "stale";
  let status: PullRequestStatus | undefined = input.first;
  let streak = 0;
  for (let reads = 1; ; reads += 1) {
    if (status !== undefined && status.state !== "open") {
      throw new RunFailure(
        "setup_failed",
        `pull request #${prNumber} is no longer open (${status.state})`,
      );
    }
    const answer = status?.headSha === head ? status.mergeable : "unknown";
    if (answer === "mergeable") return "stale";
    streak = answer === "conflicting" ? streak + 1 : 0;
    if (streak >= CONFLICTING_STREAK) return "conflicting";
    if (reads >= CONFLICT_READS_MAX) return "unconfirmed";
    await deps.wait(CONFLICT_READ_INTERVAL_MS);
    stop.check();
    status = await deps.pullRequests.state(repository, prNumber);
    stop.check();
  }
}
