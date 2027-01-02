import type { Clock } from "@/server/application/ports/clock";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { IssueLeftoverStore } from "@/server/application/ports/issue-leftover-store";
import {
  isLeftoverCheckDue,
  needsLeftoverRead,
} from "@/server/domain/issue-leftover";

export type CheckLeftoverIssues = () => Promise<void>;

/**
 * マージで完了したタスクの、元の Issue が開いたまま残っていないかを確かめるユースケースを作る。
 *
 * 対象(`IssueLeftoverStore.listTargets`)の Issue の状態を、まとめて読み、開いているか、閉じているか、読めなかったかを記録する。
 * 記録するだけで、GitHub には何も書かない。Issue を閉じるのは、人か、任せたエージェントが選んだときだけである。
 * 設定の「Issue からの追加」が切れていても行う。ファクトリーが Issue を足すかを決める設定で、足した後の Issue の扱いを決めるものではないため。
 * マージを取り込んでから `LEFTOVER_CHECK_DELAY_MS` がたつまでは、読まない。GitHub が、PR の本文の行で Issue を閉じ終える前に読まないため。
 * 閉じたと読んだ Issue と、残すと決めた Issue と、閉じる予定が進行中か済んだ Issue は、読まない(`needsLeftoverRead`)。
 * 問い合わせに失敗したときと、答えにない Issue(消えた、権限がない)は、読めなかったと記録する。開いているとも閉じたとも言わないため。
 * ログには、固定の文だけを書く。同じ文は、続けては出さない。
 *
 * @param deps 記録の保存先、Issue の状態を読む ports、時刻の ports、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createCheckLeftoverIssues(deps: {
  readonly store: Pick<IssueLeftoverStore, "listTargets" | "record">;
  readonly github: Pick<GithubIssues, "readIssueStates">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
}): CheckLeftoverIssues {
  // 最後に出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  let lastFailure: string | undefined;

  return async () => {
    const now = deps.clock.now();
    const ids = deps.store
      .listTargets()
      .filter(
        (target) =>
          isLeftoverCheckDue(target.mergedAt, now) &&
          needsLeftoverRead(target.record, target.closure),
      )
      .map((target) => target.issue.id);
    if (ids.length === 0) return;
    const answer = await deps.github.readIssueStates(ids);
    if (answer.ok) {
      lastFailure = undefined;
    } else {
      const message = `Could not read the state of the Issues of the merged work items (${answer.failure})`;
      if (message !== lastFailure) deps.log(message);
      lastFailure = message;
    }
    deps.store.record(
      new Map(
        ids.map((id) => [
          id,
          (answer.ok ? answer.value.get(id) : undefined) ?? "unreadable",
        ]),
      ),
      deps.clock.now(),
    );
  };
}
