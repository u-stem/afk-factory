import { createLogOnce } from "@/server/application/log-once";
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
  type DefaultBranchHead,
  judgeByDefaultBranchHead,
  judgePostMergeCi,
  type MergeCheckState,
} from "@/server/domain/post-merge";

export type WatchMergedPullRequests = () => Promise<void>;

/**
 * マージのコミットの CI を待つタスクを見張るユースケースを作る。
 *
 * 見張るのは、状態が `merge_checking` のタスクである(`PostMergeWatchStore.listChecking`)。CI の失敗が決まったタスクも、タスクが完了になるまで読み続ける。
 * タスクは、CI が決まるまで完了にならないので、短い間隔で回す(`src/server/main.ts` の `POST_MERGE_INTERVAL_MS`)。待つタスクがなければ、保存先を読むだけで、GitHub には問い合わせない。
 * 1回で、結果を次のとおりに書く。決まった結果のうち、後から変えるのは、失敗から成功への1通りだけである(`canReplacePostMergeCi`)。
 * - CI: マージのコミットのチェックの状態を、リポジトリごとに1回の問い合わせでまとめて読む。
 *   決め方は `judgePostMergeCi` にある。まだ終わっていないチェックと、まだ付いていないチェックは、決めずに次の回に任せる。
 *   取り消されただけのコミット(`cancelled`)は、そのリポジトリの既定のブランチの先頭を読んで決める(`judgeByDefaultBranchHead`)。
 *   取り消されたコミットも、前の回までに失敗が決まったコミットもなければ、先頭は読まない。先頭を読めなかったときも、決めずに次の回に任せる。
 *   ほかのコミットの結果は、先頭を読めなくても書く。
 *   成功と CI がないことが決まれば、保存先がタスクを完了にする。失敗が決まれば、タスクは待つ状態に残る。
 *   失敗の後に、流し直しが取り消されて `cancelled` になったコミットも、同じく先頭で決める。
 *   CI を流し直して通れば、後の回が成功に書き換えて、完了にする。流し直しが終わらない間は、失敗のままにする。
 *   失敗が決まったコミットを含む先頭の CI が通っていれば、失敗の結果を残したまま、完了にする(`finishRecovered`)。
 *   今のコードは通っていて、人にしてもらうことがないため。結果を残すのは、変更が壊したのか、テストが不安定だったのかを、決められないためである。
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
    "listChecking" | "recordCi" | "releaseUnwatched" | "finishRecovered"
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

  // コミットのチェックの状態から、結果を書く。既定のブランチの先頭でも決めるコミットなら、真を返す。
  function settleByCommit(
    merge: PostMergeCheck,
    state: MergeCheckState,
    now: Date,
  ): boolean {
    if (state === "cancelled") return true;
    const result = judgePostMergeCi(state, merge.mergedAt, now);
    if (result === null || !canReplacePostMergeCi(merge.ci, result)) {
      return merge.ci === "failed";
    }
    if (!deps.isStopped()) deps.store.recordCi(merge.runId, result, now);
    return false;
  }

  // 既定のブランチの先頭から、取り消されたコミットの結果を書き、失敗したコミットのタスクを完了にする。
  function settleByHead(
    merge: PostMergeCheck,
    state: MergeCheckState,
    head: DefaultBranchHead | null,
    now: Date,
  ): void {
    const result = judgeByDefaultBranchHead(head);
    if (result === null || !canReplacePostMergeCi(merge.ci, result)) return;
    if (state === "cancelled") {
      deps.store.recordCi(merge.runId, result, now);
    } else {
      deps.store.finishRecovered(merge.runId, now);
    }
  }

  // リポジトリ1つを見る。どのリポジトリでも起きる失敗か、サーバーの停止で、回を終えるなら偽を返す。
  async function watchRepository(
    repository: string,
    group: readonly PostMergeCheck[],
    now: Date,
  ): Promise<boolean> {
    const answer = await deps.github.readMergeCheckStates(
      repository,
      group.map((merge) => merge.mergeCommitSha),
    );
    if (deps.isStopped()) return false;
    if (!answer.ok) {
      checkLogs.log(
        `Could not read the check state of the merge commits of ${repository} (${answer.failure})`,
      );
      return !failsForAllRepositories(answer.failure);
    }
    // 先頭で決めるコミットは、ほかのコミットの結果を書いた後に、先頭を読んで決める。
    const byHead: [PostMergeCheck, MergeCheckState][] = [];
    for (const merge of group) {
      const state = answer.value.get(merge.mergeCommitSha);
      // 引けなかったコミットは、状態が分からないものとして、何も変えない。黙って待たせないよう、ログには残す。
      if (state === undefined) {
        checkLogs.log(
          `Could not find the merge commit of a pull request of ${repository}`,
        );
      } else if (settleByCommit(merge, state, now)) {
        byHead.push([merge, state]);
      }
    }
    if (deps.isStopped()) return false;
    for (const [merge, state] of byHead) {
      const head = await deps.github.readDefaultBranchHead(
        repository,
        merge.mergeCommitSha,
      );
      if (deps.isStopped()) return false;
      if (!head.ok) {
        checkLogs.log(
          `Could not read the head of the default branch of ${repository} (${head.failure})`,
        );
        // 同じリポジトリの、ほかのコミットも、同じ理由で読めないので、次のリポジトリに進む。
        return !failsForAllRepositories(head.failure);
      }
      if (head.value === null) {
        checkLogs.log(
          `Could not read the head of the default branch of ${repository}`,
        );
      }
      settleByHead(merge, state, head.value, now);
    }
    return true;
  }

  async function watchChecks(
    merges: readonly PostMergeCheck[],
    now: Date,
  ): Promise<void> {
    const byRepository = Map.groupBy(merges, ({ repository }) => repository);
    try {
      for (const [repository, group] of byRepository) {
        if (deps.isStopped()) return;
        if (!(await watchRepository(repository, group, now))) return;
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
