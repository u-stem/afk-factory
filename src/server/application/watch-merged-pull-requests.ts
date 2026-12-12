import type { Clock } from "@/server/application/ports/clock";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type {
  PostMergeWatchStore,
  WatchedMerge,
} from "@/server/application/ports/post-merge-watch-store";
import {
  judgePostMergeCi,
  POST_MERGE_WATCH_WINDOW_MS,
} from "@/server/domain/post-merge";

export type WatchMergedPullRequests = () => Promise<void>;

/**
 * マージされた PR を、マージの後もしばらく見張るユースケースを作る。
 *
 * 見張るのは、ファクトリーが作った PR のうち、マージのコミットを記録したものである(`sync-pull-requests.ts`)。
 * マージを取り込んでから `POST_MERGE_WATCH_WINDOW_MS` の間だけ見張り、その後は結果が決まっていなくても追わない。
 * 1回で、まだ決まっていない結果を、次のとおりに書く。決まった結果は、後から変えない。
 * - CI: マージのコミットのチェックの状態を、リポジトリごとに1回の問い合わせでまとめて読む。
 *   決め方は `judgePostMergeCi` にある。まだ終わっていないチェックと、まだ付いていないチェックは、決めずに次の回に任せる。
 * 状態を読めなかったとき(回数の上限を含む)は、その回を止める。次の回にまた読む。
 * 読めなかったことのログは、固定の文と、リポジトリの名前だけを書く。同じ文は、続けては出さない。
 * 例外は `onError` に渡し、その回を終える。GitHub と PR には、何も書かない。
 *
 * @param deps 保存先、チェックの状態を読む ports、時刻の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createWatchMergedPullRequests(deps: {
  readonly store: Pick<PostMergeWatchStore, "listWatched" | "recordCi">;
  readonly github: Pick<GithubMergeChecks, "readMergeCheckStates">;
  readonly clock: Clock;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): WatchMergedPullRequests {
  // 出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  // 読めなかったことのない回が終わったら空にする。直った後にまた起きたときは、出し直す。
  const logged = new Set<string>();

  async function watchChecks(now: Date): Promise<void> {
    const sinceMs = now.getTime() - POST_MERGE_WATCH_WINDOW_MS;
    const byRepository = new Map<string, WatchedMerge[]>();
    for (const merge of deps.store.listWatched(sinceMs)) {
      const merges = byRepository.get(merge.repository);
      if (merges === undefined) byRepository.set(merge.repository, [merge]);
      else merges.push(merge);
    }
    for (const [repository, merges] of byRepository) {
      if (deps.isStopped()) return;
      const answer = await deps.github.readMergeCheckStates(
        repository,
        merges.map((merge) => merge.mergeCommitSha),
      );
      if (!answer.ok) {
        const message = `Could not read the check state of the merge commits of ${repository} (${answer.failure})`;
        if (!logged.has(message)) deps.log(message);
        logged.add(message);
        return;
      }
      for (const merge of merges) {
        const state = answer.value.get(merge.mergeCommitSha);
        // 引けなかったコミットは、状態が分からないものとして、何も変えない。
        if (state === undefined) continue;
        const result = judgePostMergeCi(state, merge.mergedAt, now);
        if (result !== null) deps.store.recordCi(merge.runId, result);
      }
    }
    logged.clear();
  }

  return async () => {
    if (deps.isStopped()) return;
    try {
      await watchChecks(deps.clock.now());
    } catch (error) {
      deps.onError(error);
    }
  };
}
