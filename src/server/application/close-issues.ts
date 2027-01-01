import { awaitWriteSlot } from "@/server/application/github-write-round";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type {
  IssueClosureStore,
  PendingClosure,
} from "@/server/application/ports/issue-closure-store";
import {
  isClosureExpired,
  issueClosingNoticeText,
} from "@/server/domain/issue-closure";

export type CloseIssues = () => Promise<void>;

/**
 * 元の Issue を閉じるユースケースを作る。GitHub の Issue を閉じるのは、ここだけである。
 *
 * 閉じる予定(`IssueClosureStore`)を、背景の回で行う。予定は、人が変更不要で完了にして「元の Issue も閉じる」を選んだとき、サブタスクがすべて完了したとき、マージの後に残った Issue を人か、任せたエージェントが閉じると選んだときに足す。完了と同じトランザクションでは、GitHub に書かない。
 * 設定の「Issue からの追加」が、切れていても行う。設定は、ファクトリーが Issue から足すかを決めるもので、足した後の Issue を閉じるかは、予定を足すときに決まっているためである。
 * 外したリポジトリの Issue も行う。許されていなければ、GitHub が断り、期限の後にあきらめる。
 * 回ごとに、1つの予定につき、次のことを行う。先に閉じ、閉じられた後で、コメントを書く。閉じる権限がないのに、閉じたと書かないためである。
 * 1. 閉じていない予定は、Issue の今の状態を読む(`readIssueStates`)。最初から閉じていれば(ほかの人が閉じた)、コメントも閉じる操作もせず、その記録だけを書く
 * 2. Issue を閉じる(`closeIssue`)。理由は「完了」である。断られたら、何も書かず、記録もせず、次の回に試し直す
 *    - 閉じる操作は、重ねても何も変わらないので、閉じたか分からないときも、次の回に試し直してよい
 *    - 閉じたか分からなかった操作が実は通っていたときは、次の回に「最初から閉じていた」と読むので、コメントは書かない。避けられない
 * 3. 閉じた後のコメントを、まだ書いていなければ、1つ書く(`issueClosingNoticeText`)。本文は固定の文で、Issue の文もエージェントの文も写さない
 *    - 自分が閉じた後の回では、Issue が閉じていても、コメントを書く。状態は読まない。1.の「最初から閉じていた」とは、閉じた記録の有無で分ける
 *    - 書けたときと、書けたか分からないとき(`unknown`)は、書き終えたと記録する。分からないものを試し直すと、二重に書くため
 *    - 確かに断られたとき(`rejected`)は、記録せず、次の回に試す。閉じる操作は繰り返さない
 *    - 書いた後に記録が失敗したときは、同じ起動の間は、書き直さない。記録だけをやり直す。メモリだけに持つので、起こし直すと忘れる
 * 予定を足した時刻から `CLOSE_ISSUE_EXPIRY_MS` を過ぎた予定は、試さずに、あきらめたと記録する。閉じた後のコメントだけが残る予定も、同じである(状態は「閉じた」のまま)。
 * ごみ箱にあるタスクの予定は、期限の内は、試さない。戻せば、続きから試す。期限を過ぎていれば、ごみ箱の中でも、あきらめる。
 * タスクを完全に消した予定は、番号が読めず、戻せないので、試さない。期限を過ぎれば、あきらめる。そうして、いつまでも残らないようにする。
 * 回数の上限に当たったとき(`rate_limited`)は、この回を終える。記録せず、次の回に試す。
 * 1回の回に動かす予定は、`MAX_WRITES_PER_ROUND` までで、続けて動かす2つの間に `WRITE_PAUSE_MS` を置く(コメントを書く回と同じ値)。
 * 試す順は、まだ試していない予定が先で、その後は、前に試した時刻が古い順にする。断られ続ける予定が、枠を占めないため。
 * 試した時刻はメモリだけに持つ。サーバーを起こし直すと忘れる。
 * 1つの予定の例外は、`onError` に渡し、次の予定に進む。
 * ログには、固定の文と、Issue の場所だけを書く。本文は書かない。同じ失敗は、予定ごと、失敗の種類ごとに、続けては書かない。
 *
 * @param deps 予定の保存先、GitHub の ports、時刻と待ちの ports、記録の出し先。
 *   `pause` は、続けて動かす2つの間の待ち(ミリ秒)。テストは、眠らずに長さだけを控える。
 * @returns 1回分を流す関数。GitHub に書くので、数秒かかることがある。
 */
export function createCloseIssues(deps: {
  readonly store: Omit<IssueClosureStore, "request">;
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
  // 断られたことをログに書いた予定と、失敗の種類。済んだら忘れる。
  type Failure = "read" | "find" | "close" | "comment";
  const logged = new Map<string, Set<Failure>>();
  // コメントを書いた(または書けたか分からない)予定。記録が失敗しても、同じ起動の間は、書き直さない。
  const commentTried = new Set<string>();

  const forget = (closure: PendingClosure) => {
    lastTried.delete(closure.issueId);
    logged.delete(closure.issueId);
    commentTried.delete(closure.issueId);
  };
  const logOnce = (
    closure: PendingClosure,
    failure: Failure,
    message: string,
  ) => {
    const kinds = logged.get(closure.issueId) ?? new Set<Failure>();
    if (kinds.has(failure)) return;
    kinds.add(failure);
    logged.set(closure.issueId, kinds);
    deps.log(message);
  };

  // 閉じた後のコメントを書く。回を終えるなら true を返す。
  async function comment(
    closure: PendingClosure,
    workItemNumber: number,
    where: string,
  ): Promise<boolean> {
    if (!commentTried.has(closure.issueId)) {
      const written = await deps.github.commentOnIssue({
        issueId: closure.issueId,
        body: issueClosingNoticeText(workItemNumber, closure.reason),
      });
      if (!written.ok) {
        if (written.outcome === "rate_limited") {
          deps.log(
            `Stopped closing Issues for a while: a rate limit on ${where}`,
          );
          return true;
        }
        if (written.outcome === "rejected") {
          logOnce(
            closure,
            "comment",
            `Could not write the comment on the Issue ${where}: it is tried again in a later round`,
          );
          return false;
        }
        // 書けたか分からない。試し直すと二重に書くので、書き終えたことにする。
        deps.log(
          `Could not tell whether the comment on the Issue ${where} was written: it is not tried again`,
        );
      }
      commentTried.add(closure.issueId);
    }
    deps.store.markCommented(closure.issueId, deps.clock.now());
    forget(closure);
    return false;
  }

  // 1つの予定を行う。回を終えるなら true を返す。
  async function handle(
    closure: PendingClosure,
    workItemNumber: number,
  ): Promise<boolean> {
    const where = `${closure.repository}#${closure.number}`;
    lastTried.set(closure.issueId, deps.clock.now().getTime());
    if (closure.closedAt === null) {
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
          "read",
          `Could not read the state of the Issue ${where}: it is tried again in a later round`,
        );
        return false;
      }
      const state = states.value.get(closure.issueId);
      if (state === "closed") {
        // 最初から閉じていた。自分が閉じた記録はないので、ほかの人が閉じたものである。何も書かない。
        deps.store.markClosedByOther(closure.issueId, deps.clock.now());
        forget(closure);
        deps.log(`The Issue ${where} was already closed`);
        return false;
      }
      // 状態が読めない Issue(消えた、権限がない)には、何も書かない。期限の後に、あきらめる。
      if (state === undefined) {
        logOnce(
          closure,
          "find",
          `Could not find the Issue ${where}: it is tried again in a later round`,
        );
        return false;
      }
      const closed = await deps.github.closeIssue(closure.issueId);
      if (!closed.ok) {
        if (closed.outcome === "rate_limited") {
          deps.log(
            `Stopped closing Issues for a while: a rate limit on ${where}`,
          );
          return true;
        }
        logOnce(
          closure,
          "close",
          `Could not close the Issue ${where}: it is tried again in a later round`,
        );
        return false;
      }
      deps.store.markClosed(closure.issueId, deps.clock.now());
      deps.log(`Closed the Issue ${where}`);
    }
    return closure.commentedAt === null
      ? comment(closure, workItemNumber, where)
      : false;
  }

  return async () => {
    // まだ試していない予定が先。同じなら、古い試しが先。並べ替えは安定しているので、記録の順(古い順)が残る。
    const pending = [...deps.store.listPending()].sort(
      (a, b) =>
        (lastTried.get(a.issueId) ?? -1) - (lastTried.get(b.issueId) ?? -1),
    );
    const round = { writes: 0 };
    for (const closure of pending) {
      try {
        // あきらめる予定は、動かす数にも、待ちにも数えない。ごみ箱のタスクの予定も、期限を過ぎていれば、あきらめる。
        if (isClosureExpired(closure.requestedAt, deps.clock.now())) {
          deps.store.markGaveUp(closure.issueId, deps.clock.now());
          forget(closure);
          deps.log(
            closure.closedAt === null
              ? `Gave up closing the Issue ${closure.repository}#${closure.number}: it is older than a day`
              : `Gave up writing the comment on the Issue ${closure.repository}#${closure.number}: it is older than a day`,
          );
          continue;
        }
        // ごみ箱にある間は、試さない。戻せば、期限の内なら、続きから試す。
        // タスクを完全に消した予定も、試さない。コメントに書く番号が読めず、戻せないため。期限が来れば、上であきらめる。
        const number = closure.workItemNumber;
        if (closure.inTrash || number === null) continue;
        if ((await awaitWriteSlot(round, deps.pause)) === "full") return;
        round.writes += 1;
        if (await handle(closure, number)) return;
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
