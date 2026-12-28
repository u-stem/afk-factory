import type { Clock } from "@/server/application/ports/clock";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type {
  PostMergeCheck,
  PostMergeWatchStore,
} from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { failsForAllRepositories } from "@/server/domain/gh-failure";
import {
  canReplacePostMergeCi,
  judgeCancelledPostMergeCi,
  judgePostMergeCi,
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
 * マージのコミットの CI を待つタスクを見張るユースケースを作る。
 *
 * 見張るのは、状態が `merge_checking` のタスクである(`PostMergeWatchStore.listChecking`)。CI の失敗が決まったタスクも、タスクが完了になるまで読み続ける。
 * タスクは、CI が決まるまで完了にならないので、短い間隔で回す(`src/server/main.ts` の `POST_MERGE_INTERVAL_MS`)。待つタスクがなければ、保存先を読むだけで、GitHub には問い合わせない。
 * 1回で、結果を次のとおりに書く。決まった結果のうち、後から変えるのは、失敗から成功への1通りだけである(`canReplacePostMergeCi`)。
 * - CI: マージのコミットのチェックの状態を、リポジトリごとに1回の問い合わせでまとめて読む。
 *   決め方は `judgePostMergeCi` にある。まだ終わっていないチェックと、まだ付いていないチェックは、決めずに次の回に任せる。
 *   取り消されただけのコミット(`cancelled`)は、そのリポジトリの既定のブランチの先頭を読んで決める(`judgeCancelledPostMergeCi`)。
 *   取り消されたコミットがなければ、先頭は読まない。先頭を読めなかったときも、決めずに次の回に任せる。
 *   ほかのコミットの結果は、先頭を読めなくても書く。
 *   成功と CI がないことが決まれば、保存先がタスクを完了にする。失敗が決まれば、タスクは待つ状態に残る。
 *   失敗の後に、流し直しが取り消されて `cancelled` になったコミットも、同じく先頭で決める。
 *   CI を流し直して通れば、後の回が成功に書き換えて、完了にする。流し直しが終わらない間は、失敗のままにする。
 *   状態を読めなかったときは、次の回にまた読む。どのリポジトリでも起きる失敗(回数の上限など。`failsForAllRepositories`)は、CI の読み出しを止める。ほかの失敗は、次のリポジトリに進む。
 * - 外したリポジトリ: プロダクトから外したリポジトリのタスクは、GitHub に問い合わせず、結果を決めずに完了にする。見張れなくなったものを、待たせ続けないため。
 *   外す前に失敗が決まっていたタスクは、そのままにする。人が完了にする。
 * 読めなかったこと(リポジトリの読み出しの失敗と、引けなかったコミット)のログは、固定の文と、リポジトリの名前だけを書く。同じ文は、続けては出さない。
 * await の後と、保存先に書く前に、サーバーを止めたかを確かめる。
 * 例外は `onError` に渡し、その回を終える。GitHub と PR には、何も書かない。
 *
 * @param deps 保存先、登録しているリポジトリ、チェックの状態を読む ports、時刻の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createWatchMergedPullRequests(deps: {
  readonly store: Pick<
    PostMergeWatchStore,
    "listChecking" | "recordCi" | "releaseUnwatched"
  >;
  /** 今も登録しているリポジトリ。外したリポジトリのタスクを、待たせ続けないために読む。 */
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly github: Pick<
    GithubMergeChecks,
    "readMergeCheckStates" | "readDefaultBranchHead"
  >;
  readonly clock: Clock;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): WatchMergedPullRequests {
  const checkLogs = createLogOnce(deps.log);

  async function watchChecks(
    merges: readonly PostMergeCheck[],
    now: Date,
  ): Promise<void> {
    const byRepository = new Map<string, PostMergeCheck[]>();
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
        const cancelled: PostMergeCheck[] = [];
        for (const merge of group) {
          const state = answer.value.get(merge.mergeCommitSha);
          // 引けなかったコミットは、状態が分からないものとして、何も変えない。黙って待たせないよう、ログには残す。
          if (state === undefined) {
            checkLogs.log(
              `Could not find the merge commit of a pull request of ${repository}`,
            );
            continue;
          }
          // 取り消されたコミットは、ほかのコミットの結果を書いた後に、先頭を読んで決める。
          if (state === "cancelled") {
            cancelled.push(merge);
            continue;
          }
          const result = judgePostMergeCi(state, merge.mergedAt, now);
          if (result === null || !canReplacePostMergeCi(merge.ci, result)) {
            continue;
          }
          if (deps.isStopped()) return;
          deps.store.recordCi(merge.runId, result, now);
        }
        for (const merge of cancelled) {
          const head = await deps.github.readDefaultBranchHead(
            repository,
            merge.mergeCommitSha,
          );
          if (deps.isStopped()) return;
          if (!head.ok) {
            checkLogs.log(
              `Could not read the head of the default branch of ${repository} (${head.failure})`,
            );
            if (failsForAllRepositories(head.failure)) return;
            // 同じリポジトリの、ほかの取り消されたコミットも、同じ理由で読めないので、次のリポジトリに進む。
            break;
          }
          if (head.value === null) {
            checkLogs.log(
              `Could not read the head of the default branch of ${repository}`,
            );
          }
          const result = judgeCancelledPostMergeCi(head.value);
          if (result === null || !canReplacePostMergeCi(merge.ci, result)) {
            continue;
          }
          deps.store.recordCi(merge.runId, result, now);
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
      const checking = deps.store.listChecking();
      if (checking.length === 0) return;
      // 名前は、GitHub が大文字と小文字を区別しないので、区別せずに合わせる。
      const registered = new Set(
        deps.products
          .listRegisteredRepositories()
          .map((repository) => repository.fullName.toLowerCase()),
      );
      const watched: PostMergeCheck[] = [];
      for (const merge of checking) {
        if (registered.has(merge.repository.toLowerCase())) {
          watched.push(merge);
        } else if (merge.ci === null) {
          // 外したリポジトリは、GitHub にも問い合わせない。見張れないので、結果を決めずに完了にする。失敗が決まったタスクは、人に任せる。
          if (deps.isStopped()) return;
          deps.store.releaseUnwatched(merge.runId, now);
        }
      }
      await watchChecks(watched, now);
    } catch (error) {
      deps.onError(error);
    }
  };
}
