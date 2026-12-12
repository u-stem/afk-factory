import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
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
  revertsCommit,
} from "@/server/domain/post-merge";

export type WatchMergedPullRequests = () => Promise<void>;

// 同じリポジトリと向き先のブランチの、マージの組。
type Group = {
  readonly repository: string;
  readonly branch: string;
  readonly merges: WatchedMerge[];
};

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
 * 1回で、まだ決まっていない結果を、次のとおりに書く。決まった結果は、後から変えない。
 * - CI: マージのコミットのチェックの状態を、リポジトリごとに1回の問い合わせでまとめて読む。
 *   決め方は `judgePostMergeCi` にある。まだ終わっていないチェックと、まだ付いていないチェックは、決めずに次の回に任せる。
 *   状態を読めなかったときは、次の回にまた読む。どのリポジトリでも起きる失敗(回数の上限など。`failsForAllRepositories`)は、CI の読み出しを止める。ほかの失敗は、次のリポジトリに進む。
 * - revert: ファクトリー専用の複製で、PR の向き先のブランチを最新にし(`sync`)、マージのコミットより後のコミットのメッセージを探す。
 *   決まった文 `This reverts commit <マージのコミットの SHA>` を含むコミットがあれば、その回の時計の時刻を、見つけた時刻として書く(`revertsCommit`)。
 *   PR の題や本文は、読まない。マージのコミットが向き先のブランチの履歴にないとき(強制 push など)は、見つからなかったものとして扱う。
 *   リポジトリと向き先のブランチの組ごとに、最新にするのは1回で、複製に触るので、git の順番待ち(`gitTurn`)の中で流す。
 *   メッセージは外から来た文なので、探すだけにして、書かず、ログに出さず、返さない。
 * 読めなかったことと、探せなかったことのログは、固定の文と、リポジトリの名前(と PR の番号)だけを書く。同じ文は、続けては出さない。
 * 見張るのは、今も登録しているリポジトリだけである。外したリポジトリのマージは、GitHub にも問い合わせず、複製も作り直さない。
 * git の例外は、固定の文のログだけを出して、次の組に進む。`onError` に渡すのは、git でない例外だけである。
 * await の後と、保存先に書く前に、サーバーを止めたかを確かめる。
 * 例外は `onError` に渡し、その回を終える。GitHub と PR には、何も書かない。
 *
 * @param deps 保存先、登録しているリポジトリ、チェックの状態を読む ports、git の ports と順番待ち、時刻の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createWatchMergedPullRequests(deps: {
  readonly store: Pick<
    PostMergeWatchStore,
    "listWatched" | "recordCi" | "recordRevert"
  >;
  /** 今も登録しているリポジトリ。外したリポジトリの見張りをやめるために読む。 */
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly github: Pick<GithubMergeChecks, "readMergeCheckStates">;
  readonly git: Pick<GitWorkspace, "sync" | "isAncestor" | "commitsBetween">;
  /** 複製に触る git を、ほかの git(着手の確かめ、片付け、PR の取り込み)と1つずつ流す錠。 */
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly clock: Clock;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): WatchMergedPullRequests {
  const checkLogs = createLogOnce(deps.log);
  const revertLogs = createLogOnce(deps.log);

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

  // 1つのマージの後に、revert のコミットがあるか。向き先のブランチの履歴に、マージのコミットがなければ、ないものとして扱う。
  async function isReverted(
    repository: string,
    head: string,
    merge: WatchedMerge,
  ): Promise<boolean> {
    if (!(await deps.git.isAncestor(repository, merge.mergeCommitSha, head))) {
      return false;
    }
    const commits = await deps.git.commitsBetween(
      repository,
      merge.mergeCommitSha,
      head,
    );
    return commits.some((commit) =>
      revertsCommit(commit.message, merge.mergeCommitSha),
    );
  }

  // 1組のリポジトリと向き先のブランチを、複製の順番待ちの中で調べる。
  async function watchGroup(group: Group, now: Date): Promise<void> {
    if (deps.isStopped()) return;
    const updateFailed = `Could not update the clone of ${group.repository} to look for reverts`;
    let synced: Awaited<ReturnType<typeof deps.git.sync>>;
    try {
      synced = await deps.git.sync(group.repository, group.branch);
    } catch {
      // 例外の文は書かない。git の出力を、ログに出さないため。
      revertLogs.log(updateFailed);
      return;
    }
    if (deps.isStopped()) return;
    if (!synced.ok) {
      revertLogs.log(updateFailed);
      return;
    }
    // origin に向き先のブランチがなければ、探す履歴がない。
    if (synced.branchHead === undefined) return;
    const head = synced.branchHead;
    for (const merge of group.merges) {
      let reverted: boolean;
      try {
        reverted = await isReverted(group.repository, head, merge);
      } catch {
        // 例外の文は書かない。git の出力を、ログに出さないため。
        revertLogs.log(
          `Could not look for a revert of the pull request ${group.repository}#${merge.prNumber}`,
        );
        continue;
      }
      if (deps.isStopped()) return;
      if (reverted) deps.store.recordRevert(merge.runId, now);
    }
  }

  async function watchReverts(
    merges: readonly WatchedMerge[],
    now: Date,
  ): Promise<void> {
    const groups = new Map<string, Group>();
    for (const merge of merges) {
      // 向き先を知らないマージは、どのブランチの履歴を探すか決められない。
      if (merge.defaultBranch === null) continue;
      const key = `${merge.repository}\0${merge.defaultBranch}`;
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, {
          repository: merge.repository,
          branch: merge.defaultBranch,
          merges: [merge],
        });
      } else group.merges.push(merge);
    }
    try {
      for (const group of groups.values()) {
        if (deps.isStopped()) return;
        await deps.gitTurn(() => watchGroup(group, now));
      }
    } finally {
      revertLogs.endRound();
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
      await watchChecks(
        watched.filter((merge) => merge.postMergeCi === null),
        now,
      );
      await watchReverts(
        watched.filter((merge) => merge.revertedAt === null),
        now,
      );
    } catch (error) {
      deps.onError(error);
    }
  };
}
