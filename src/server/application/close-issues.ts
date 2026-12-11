import type { Clock } from "@/server/application/ports/clock";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type {
  IssueClosureStore,
  PendingClosure,
} from "@/server/application/ports/issue-closure-store";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import {
  isClosureExpired,
  issueClosingNoticeText,
} from "@/server/domain/issue-closure";

export type CloseIssues = () => Promise<void>;

/**
 * 変更不要で完了にした項目の、元の Issue を閉じるユースケースを作る。
 *
 * 人が「元の Issue も閉じる」を選んだ予定(`IssueClosureStore`)を、背景の回で行う。完了と同じトランザクションでは、GitHub に書かない。
 * 設定の「Issue からの追加」が、切れていても行う。ファクトリーが Issue から足すかを決める設定ではなく、人が押して頼んだ操作だからである。
 * 外したリポジトリの Issue も行う。許されていなければ、GitHub が断り、期限の後にあきらめる。
 * 回ごとに、1つの予定につき、次のことを行う。
 * 1. Issue の今の状態を読む(`readIssueStates`)。すでに閉じていれば、コメントも閉じる操作もせず、閉じた記録だけを書く
 * 2. 閉じる前のコメントを、まだ書いていなければ、1つ書く(`issueClosingNoticeText`)。本文は固定の文で、Issue の文もエージェントの文も写さない
 *    - 書けたときと、書けたか分からないとき(`unknown`)は、書き終えたと記録する。分からないものを試し直すと、二重に書くため
 *    - 確かに断られたとき(`rejected`)は、記録せず、次の回に試し直す
 * 3. Issue を閉じる(`closeIssue`)。理由は「完了」である。断られたら、記録せず、次の回に試し直す
 *    - 閉じる操作は、重ねても何も変わらないので、閉じたか分からないときも、次の回に試し直してよい。その回は、1.で閉じたと分かれば、何も書かない
 * コメントが済んで、閉じる操作だけが残った予定は、コメントを書き直さない。
 * 人が選んだ時刻から `CLOSE_ISSUE_EXPIRY_MS` を過ぎた予定は、試さずに、あきらめたと記録する。
 * 回数の上限に当たったとき(`rate_limited`)は、この回を終える。記録せず、次の回に試す。
 * 1回の回に動かす予定は、`MAX_WRITES_PER_ROUND` までで、続けて動かす2つの間に `WRITE_PAUSE_MS` を置く(コメントを書く回と同じ値)。
 * 試す順は、まだ試していない予定が先で、その後は、前に試した時刻が古い順にする。断られ続ける予定が、枠を占めないため。
 * 試した時刻はメモリだけに持つ。サーバーを起こし直すと忘れる。
 * 1つの予定の例外は、`onError` に渡し、次の予定に進む。
 * ログには、固定の文と、Issue の場所だけを書く。本文は書かない。
 *
 * @param deps 予定の保存先、GitHub の ports、時刻と待ちの ports、記録の出し先。
 *   `pause` は、続けて動かす2つの間の待ち(ミリ秒)。テストは、眠らずに長さだけを控える。
 * @returns 1回分を流す関数。GitHub に書くので、数秒かかることがある。
 */
export function createCloseIssues(deps: {
  readonly store: IssueClosureStore;
  readonly github: Pick<
    GithubIssues,
    "readIssueStates" | "commentOnIssue" | "closeIssue"
  >;
  readonly clock: Clock;
  readonly pause: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): CloseIssues {
  // 予定ごとに、最後に試した時刻(ミリ秒)。
  const lastTried = new Map<string, number>();
  // 断られたことをログに書いた予定。済んだら忘れる。
  const logged = new Set<string>();

  const forget = (closure: PendingClosure) => {
    lastTried.delete(closure.issueId);
    logged.delete(closure.issueId);
  };
  const logOnce = (closure: PendingClosure, message: string) => {
    if (logged.has(closure.issueId)) return;
    logged.add(closure.issueId);
    deps.log(message);
  };

  // 1つの予定を行う。回を終えるなら true を返す。
  async function handle(closure: PendingClosure): Promise<boolean> {
    const where = `${closure.repository}#${closure.number}`;
    lastTried.set(closure.issueId, deps.clock.now().getTime());
    const states = await deps.github.readIssueStates([closure.issueId]);
    if (!states.ok) {
      if (states.failure === "gh_rate_limited") {
        deps.log(
          `Stopped closing Issues for a while: a rate limit on ${where}`,
        );
        return true;
      }
      logOnce(
        closure,
        `Could not read the state of the Issue ${where}: it is tried again in a later round`,
      );
      return false;
    }
    const state = states.value.get(closure.issueId);
    if (state === "closed") {
      deps.store.markClosed(closure.issueId, deps.clock.now());
      forget(closure);
      deps.log(`The Issue ${where} was already closed`);
      return false;
    }
    // 状態が読めない Issue(消えた、権限がない)には、何も書かない。期限の後に、あきらめる。
    if (state === undefined) {
      logOnce(
        closure,
        `Could not find the Issue ${where}: it is tried again in a later round`,
      );
      return false;
    }
    if (closure.commentedAt === null) {
      const comment = await deps.github.commentOnIssue({
        issueId: closure.issueId,
        body: issueClosingNoticeText(closure.workItemNumber),
      });
      if (!comment.ok) {
        if (comment.outcome === "rate_limited") {
          deps.log(
            `Stopped closing Issues for a while: a rate limit on ${where}`,
          );
          return true;
        }
        if (comment.outcome === "rejected") {
          logOnce(
            closure,
            `Could not write the comment on the Issue ${where}: it is tried again in a later round`,
          );
          return false;
        }
        // 書けたか分からない。試し直すと二重に書くので、書き終えたことにして、閉じる操作へ進む。
        deps.log(
          `Could not tell whether the comment on the Issue ${where} was written: it is not tried again`,
        );
      }
      deps.store.markCommented(closure.issueId, deps.clock.now());
    }
    const closed = await deps.github.closeIssue(closure.issueId);
    if (closed.ok) {
      deps.store.markClosed(closure.issueId, deps.clock.now());
      forget(closure);
      deps.log(`Closed the Issue ${where}`);
      return false;
    }
    if (closed.outcome === "rate_limited") {
      deps.log(`Stopped closing Issues for a while: a rate limit on ${where}`);
      return true;
    }
    logOnce(
      closure,
      `Could not close the Issue ${where}: it is tried again in a later round`,
    );
    return false;
  }

  return async () => {
    // まだ試していない予定が先。同じなら、古い試しが先。並べ替えは安定しているので、記録の順(古い順)が残る。
    const pending = [...deps.store.listPending()].sort(
      (a, b) =>
        (lastTried.get(a.issueId) ?? -1) - (lastTried.get(b.issueId) ?? -1),
    );
    let writes = 0;
    for (const closure of pending) {
      try {
        // あきらめる予定は、動かす数にも、待ちにも数えない。
        if (isClosureExpired(closure.requestedAt, deps.clock.now())) {
          deps.store.markGaveUp(closure.issueId, deps.clock.now());
          forget(closure);
          deps.log(
            `Gave up closing the Issue ${closure.repository}#${closure.number}: it is older than a day`,
          );
          continue;
        }
        if (writes >= MAX_WRITES_PER_ROUND) return;
        if (writes > 0) await deps.pause(WRITE_PAUSE_MS);
        writes += 1;
        if (await handle(closure)) return;
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
