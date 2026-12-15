import type { Clock } from "@/server/application/ports/clock";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type {
  PostMergeWatchStore,
  WatchedMerge,
} from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { failsForAllRepositories } from "@/server/domain/gh-failure";
import {
  judgePostMergeCi,
  POST_MERGE_WATCH_WINDOW_MS,
} from "@/server/domain/post-merge";

export type WatchMergedPullRequests = () => Promise<void>;

// 出した記録のログの置き場。同じ文を、毎回の回で出さないため。メモリだけに持つ。
function createLogOnce(log: (message: string) => void) {
  const logged = new Set<string>();
  let failed = false;
  return {
    log(message: string) {
      failed = true;
      if (!logged.has(message)) log(message);
      logged.add(message);
    },
    // 回が終わったとき、その回に記録がなければ、出した文を忘れる。直った後にまた起きたときは、出し直すため。
    endRound() {
      if (!failed) logged.clear();
      failed = false;
    },
  };
}

/**
 * マージされた PR を、マージの後もしばらく見張るユースケースを作る。
 *
 * 見張るのは、ファクトリーが作った PR のうち、マージのコミットを記録したものである(`sync-pull-requests.ts`)。
 * マージを取り込んでから `POST_MERGE_WATCH_WINDOW_MS` の間だけ見張り、その後は結果が決まっていなくても追わない。
 * 1回で、まだ決まっていない CI の結果を、次のとおりに書く。決まった結果は、後から変えない。
 * マージのコミットのチェックの状態を、リポジトリごとに1回の問い合わせでまとめて読む。
 * 決め方は `judgePostMergeCi` にある。まだ終わっていないチェックと、まだ付いていないチェックは、決めずに次の回に任せる。
 * 状態を読めなかったときは、次の回にまた読む。どのリポジトリでも起きる失敗(回数の上限など。`failsForAllRepositories`)は、CI の読み出しを止める。ほかの失敗は、次のリポジトリに進む。
 * 読めなかったことのログは、固定の文と、リポジトリの名前だけを書く。同じ文は、続けては出さない。
 * 見張るのは、今も登録しているリポジトリだけである。外したリポジトリのマージは、GitHub にも問い合わせない。
 * await の後と、保存先に書く前に、サーバーを止めたかを確かめる。
 * 例外は `onError` に渡し、その回を終える。GitHub と PR には、何も書かない。
 *
 * @param deps 保存先、登録しているリポジトリ、チェックの状態を読む ports、時刻の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createWatchMergedPullRequests(deps: {
  readonly store: Pick<PostMergeWatchStore, "listWatched" | "recordCi">;
  /** 今も登録しているリポジトリ。外したリポジトリの見張りをやめるために読む。 */
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly github: Pick<GithubMergeChecks, "readMergeCheckStates">;
  readonly clock: Clock;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): WatchMergedPullRequests {
  const checkLogs = createLogOnce(deps.log);

  async function watchChecks(
    merges: readonly WatchedMerge[],
    now: Date,
  ): Promise<void> {
    const byRepository = new Map<string, WatchedMerge[]>();
    for (const merge of merges) {
      const group = byRepository.get(merge.repository);
      if (group === undefined) byRepository.set(merge.repository, [merge]);
      else group.push(merge);
    }
    try {
      for (const [repository, group] of byRepository) {
        if (deps.isStopped()) return;
        const answer = await deps.github.readMergeCheckStates(
          repository,
          group.map((merge) => merge.mergeCommitSha),
        );
        if (deps.isStopped()) return;
        if (!answer.ok) {
          checkLogs.log(
            `Could not read the check state of the merge commits of ${repository} (${answer.failure})`,
          );
          // どのリポジトリでも起きる失敗は、その回を止める。ほかの失敗は、次のリポジトリに進む。
          if (failsForAllRepositories(answer.failure)) return;
          continue;
        }
        for (const merge of group) {
          const state = answer.value.get(merge.mergeCommitSha);
          // 引けなかったコミットは、状態が分からないものとして、何も変えない。
          if (state === undefined) continue;
          const result = judgePostMergeCi(state, merge.mergedAt, now);
          if (result === null) continue;
          if (deps.isStopped()) return;
          deps.store.recordCi(merge.runId, result);
        }
      }
    } finally {
      checkLogs.endRound();
    }
  }

  return async () => {
    if (deps.isStopped()) return;
    try {
      const now = deps.clock.now();
      const sinceMs = now.getTime() - POST_MERGE_WATCH_WINDOW_MS;
      // 今も登録しているリポジトリだけを見張る。外したリポジトリは、GitHub にも問い合わせず、複製を作り直さない。
      // 名前は、GitHub が大文字と小文字を区別しないので、区別せずに合わせる。
      const registered = new Set(
        deps.products
          .listRegisteredRepositories()
          .map((repository) => repository.fullName.toLowerCase()),
      );
      const watched = deps.store
        .listWatched(sinceMs)
        .filter((merge) => registered.has(merge.repository.toLowerCase()));
      await watchChecks(watched, now);
    } catch (error) {
      deps.onError(error);
    }
  };
}
