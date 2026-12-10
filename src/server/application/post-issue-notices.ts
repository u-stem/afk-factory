import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type {
  IssueIntakeStore,
  PendingNotice,
} from "@/server/application/ports/issue-intake-store";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import {
  addedNoticeText,
  declineNoticeText,
  isNoticeExpired,
} from "@/server/domain/issue-notice";

export type PostIssueNotices = () => Promise<void>;

// コメントの全文。種類ごとに、domain の文を選ぶ。知らせない理由には undefined。
function bodyOf(notice: PendingNotice): string | undefined {
  switch (notice.kind) {
    case "added":
      return addedNoticeText(notice.workItemNumber);
    case "declined":
      return declineNoticeText(notice.reason);
  }
}

// 記録のキー。同じ知らせを、同じキーで数える。断った理由の知らせは、理由ごとに別の知らせである。
function keyOf(notice: PendingNotice): string {
  return notice.kind === "added"
    ? `added|${notice.issueId}`
    : `declined|${notice.issueId}|${notice.reason}`;
}

/**
 * ファクトリーが Issue に書くコメントを、書くユースケースを作る。
 *
 * 書くのは、次の2つである。本文は、決まった文で、Issue の文を写さない。
 * - Issue を作業項目にしたことの知らせ
 * - ラベルを付けた本人に、Issue を作業項目にしなかった理由と、付け直し方を伝える知らせ。ほかの人が付けたラベルには、書かない
 *   同じ理由は、1つの Issue に1回までである(`IssueIntakeStore`)
 * Issue からの追加が切れていれば、何もしない。
 * 書き終えていない知らせは、保存先が覚えている(`IssueIntakeStore.listPendingNotices`)。回ごとに、1つの知らせを、1回までだけ試す。
 * 次の知らせは、書かずに、もう試さないことにする(`IssueIntakeStore.markSkipped`)。足したことの知らせは、書き終えたことにする。断った理由は、知らせ終えた理由にしない。付け直して、また知らせると決めれば、知らせる。
 * - 足すか断るかを決めてから、`NOTICE_EXPIRY_MS` を過ぎたもの。書けないまま何週間も過ぎた後に、書かない
 * - 足したことの知らせで、Issue が閉じられたために、作業項目が中止になったもの
 * 書いた後に、記録を書く前に、サーバーが止まると、記録が残らず、起動し直した後に、同じコメントをもう一度書くことがある。受け入れている。
 * - 書けたときと、書けたか分からないとき(`unknown`)は、書き終えたと記録する。分からないものを試し直すと、二重に書くため
 * - 確かに断られたとき(`rejected`)は、記録せず、次の回に試し直す。ログは、同じ知らせについて1回だけ書く
 * - 回数の上限に当たったとき(`rate_limited`)は、この回を終える。記録せず、次の回に試す
 * 1回の回に書く数は、`MAX_WRITES_PER_ROUND` までで、続けて書く2つの間に `WRITE_PAUSE_MS` を置く(返信の投稿と同じ値)。
 * 試す順は、まだ試していない知らせが先で、その後は、前に試した時刻が古い順にする。断られ続ける知らせが、枠を占めないため。
 * 試した時刻はメモリだけに持つ。サーバーを起こし直すと忘れる。
 * 書く前と待った後に、設定が切れていないかを確かめる。切れていれば、その先は書かない。
 * 1つの知らせの例外は、`onError` に渡し、次の知らせに進む。
 * ログには、固定の文と、Issue の場所だけを書く。本文は書かない。
 *
 * @param deps 設定、Issue の扱いの保存先、コメントを書く ports、時刻と待ちの ports、記録の出し先。
 *   `pause` は、続けて書く2つの間の待ち(ミリ秒)。テストは、眠らずに長さだけを控える。
 * @returns 1回分を流す関数。GitHub に書くので、数秒かかることがある。
 */
export function createPostIssueNotices(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<
    IssueIntakeStore,
    | "listPendingNotices"
    | "markNoticed"
    | "markSkipped"
    | "wasCanceledForClosedIssue"
  >;
  readonly github: Pick<GithubIssues, "commentOnIssue">;
  readonly clock: Clock;
  readonly pause: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): PostIssueNotices {
  const enabled = () => deps.settings.get().issueIntake;
  // 知らせごとに、最後に試した時刻(ミリ秒)。
  const lastTried = new Map<string, number>();
  // 断られたことをログに書いた知らせ。書けたら忘れる。
  const loggedRejections = new Set<string>();

  const forget = (notice: PendingNotice) => {
    lastTried.delete(keyOf(notice));
    loggedRejections.delete(keyOf(notice));
  };
  // 書けた(か、書けたか分からない)知らせを、書き終えたと記録する。
  const settle = (notice: PendingNotice) => {
    deps.store.markNoticed(notice, deps.clock.now());
    forget(notice);
  };
  // 書かない知らせを、もう試さないと記録する。断った理由は、知らせ終えた理由にしない(`IssueIntakeStore.markSkipped`)。
  const skip = (notice: PendingNotice) => {
    deps.store.markSkipped(notice, deps.clock.now());
    forget(notice);
  };

  // 書かずに、書き終えたことにする知らせか。書かない理由を返す。書くなら undefined。
  // - 古くなった知らせ(`isNoticeExpired`)。何週間も後に、突然書かない
  // - 足したことの知らせで、Issue が閉じられたために、作業項目が中止になったもの。閉じた Issue に、足したと書かない
  function skipReason(notice: PendingNotice): string | undefined {
    if (isNoticeExpired(notice.decidedAt, deps.clock.now())) {
      return "it is older than a day";
    }
    if (
      notice.kind === "added" &&
      deps.store.wasCanceledForClosedIssue(notice.workItemId)
    ) {
      return "the work item was canceled because the Issue is closed";
    }
    return undefined;
  }

  // 1つの知らせを書く。回を終えるなら true を返す。
  async function post(notice: PendingNotice): Promise<boolean> {
    const where = `${notice.repository}#${notice.number}`;
    const body = bodyOf(notice);
    // 知らせない理由は、保存先が返さない。返ってきても、書かずに、もう試さないことにして、毎回の回で数えないようにする。
    if (body === undefined) {
      skip(notice);
      return false;
    }
    lastTried.set(keyOf(notice), deps.clock.now().getTime());
    const answer = await deps.github.commentOnIssue({
      issueId: notice.issueId,
      body,
    });
    if (answer.ok) {
      settle(notice);
      deps.log(`Wrote a comment on the Issue ${where} (${notice.kind})`);
      return false;
    }
    switch (answer.outcome) {
      case "rate_limited":
        deps.log(
          `Stopped writing comments on Issues for a while: a rate limit on ${where}`,
        );
        return true;
      case "unknown":
        settle(notice);
        deps.log(
          `Could not tell whether the comment on the Issue ${where} was written: it is not tried again`,
        );
        return false;
      case "rejected":
        if (!loggedRejections.has(keyOf(notice))) {
          loggedRejections.add(keyOf(notice));
          deps.log(
            `Could not write the comment on the Issue ${where}: it is tried again in a later round`,
          );
        }
        return false;
    }
  }

  return async () => {
    if (!enabled()) return;
    // まだ試していない知らせが先。同じなら、古い試しが先。並べ替えは安定しているので、記録の順(古い順)が残る。
    const pending = [...deps.store.listPendingNotices()].sort(
      (a, b) =>
        (lastTried.get(keyOf(a)) ?? -1) - (lastTried.get(keyOf(b)) ?? -1),
    );
    let writes = 0;
    for (const notice of pending) {
      // 書かない知らせは、書く数にも、待ちにも数えない。
      try {
        const reason = skipReason(notice);
        if (reason !== undefined) {
          skip(notice);
          deps.log(
            `Did not write the ${notice.kind} comment on the Issue ${notice.repository}#${notice.number}: ${reason}`,
          );
          continue;
        }
      } catch (error) {
        deps.onError(error);
        continue;
      }
      if (writes >= MAX_WRITES_PER_ROUND) return;
      if (writes > 0) await deps.pause(WRITE_PAUSE_MS);
      // 待つ間に、設定が切れたかもしれない。切れていれば、書かない。
      if (!enabled()) return;
      writes += 1;
      try {
        if (await post(notice)) return;
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
