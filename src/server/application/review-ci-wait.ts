import type { Clock } from "@/server/application/ports/clock";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import {
  CI_RECHECK_MS,
  CI_REGISTER_GRACE_MS,
  CI_WAIT_CAP_MS,
  ciProgress,
  type HeadChecks,
} from "@/server/domain/commit-checks";

/** レビューのタスクの PR の、先頭のコミットのチェックを読む。読めなかったときは undefined。 */
export type ReadHeadChecks = (
  workItemId: string,
) => Promise<HeadChecks | undefined>;

/**
 * レビューのタスクの PR の、先頭のコミットのチェックを読む関数を作る。
 *
 * タスクが結んだ PR を、保存した記録から引き、GitHub で読む。
 * PR の記録がないときと、記録が別のタスクに結び直されているときと、PR が読めないときは、読めなかったものとして undefined を返す。
 * そのとき、着手の確かめは待たずに、準備が失敗か中止にする。
 *
 * @param deps `pullRequestIntake` はタスクが結んだ PR の記録。`reviewPullRequests` は GitHub の読み出し。
 * @returns チェックを読む関数。
 */
export function createReadHeadChecks(deps: {
  readonly pullRequestIntake: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly reviewPullRequests: Pick<GithubReviewPullRequests, "readHeadChecks">;
}): ReadHeadChecks {
  return async (workItemId) => {
    const location = deps.pullRequestIntake.findByWorkItem(workItemId);
    if (location === undefined || location.superseded) return undefined;
    const answer = await deps.reviewPullRequests.readHeadChecks(location.id);
    return answer.ok ? (answer.value ?? undefined) : undefined;
  };
}

/** レビューのタスクが、PR の CI の終わりを待つ状態を持つもの。 */
export type ReviewCiWait = {
  /**
   * レビューのタスクが、CI の終わりを待つべきかを答える。
   *
   * PR の先頭のコミットのチェックに、終わっていないものがあれば、待つ。
   * チェックが1つも報告されていなくても、先頭のコミットを初めて見てから、短い間(`CI_REGISTER_GRACE_MS`)は待つ。push の数秒後に、チェックが付くため。
   * 次のときは、待たない。
   * - チェックが1つも報告されないまま、短い間が過ぎた
   * - 待ち始めてから、上限(`CI_WAIT_CAP_MS`)が過ぎた
   * - PR が開いていない、PR が見つからない
   * - チェックを読めず、前の読み出しで待っていなかった(記録がない)
   * チェックを読めなかったときは、前の答えを続ける。前に待っていて、上限が過ぎていなければ、上限まで待つ。gh の一時の失敗で、すぐ着手しないため。
   * 待ち始めた時刻は、先頭のコミットごとに数える。新しい push で先頭が変われば、数え直す。
   * 終わって、また動き出したチェックも、同じ先頭のコミットなら、待ち始めた時刻から数える。上限は、延びない。
   * 待つ間は、`CI_RECHECK_MS` に1回だけ読む。どの答えも、その間は使い回す。それより短い間隔の呼び出しは、前の答えを使う。
   * 上限が過ぎたタスクは、先頭が変わらない限り、待ち直さない。着手できなかった回の後に、待ち直さないため。
   *
   * @param workItemId レビューのタスクの ID。
   * @returns 待つべきなら true。
   */
  waits(workItemId: string): Promise<boolean>;
  /**
   * タスクの待ちの記録を捨てる。タスクに着手したときに呼ぶ。
   *
   * @param workItemId レビューのタスクの ID。
   */
  settle(workItemId: string): void;
  /**
   * タスクの待ちの記録のうち、`workItemIds` にないタスクのものを捨てる。
   * 着手の候補でなくなったタスクの記録を、残さないため。
   *
   * @param workItemIds 今の着手の候補の ID。
   */
  keepOnly(workItemIds: ReadonlySet<string>): void;
};

// タスクごとに覚える、待ちの様子。
// `limitMs` は、最後に読んだときの待つ長さの上限。チェックが動いているときは `CI_WAIT_CAP_MS`、まだ付いていないときは `CI_REGISTER_GRACE_MS`、終わっているか読めなかったときは 0。
// `capped` は、動いているチェックを待つ上限(`CI_WAIT_CAP_MS`)が過ぎたこと。先頭が変わるまで、戻らない。
// `headSha` は、まだ読めていないとき null。
type Entry = {
  readonly headSha: string | null;
  /** 先頭のコミットを初めて見た時刻(ミリ秒)。 */
  readonly since: number;
  /** 最後に読んだ時刻(ミリ秒)。読めなかったときも、その時刻。 */
  readonly checkedAt: number;
  readonly limitMs: number;
  readonly capped: boolean;
  readonly waiting: boolean;
};

// 時刻から、上限が過ぎたかと、待つべきかを決め直す。
function aged(entry: Entry, now: number): Entry {
  const capped =
    entry.capped ||
    (entry.limitMs === CI_WAIT_CAP_MS && now - entry.since >= CI_WAIT_CAP_MS);
  return {
    ...entry,
    capped,
    waiting: !capped && now - entry.since < entry.limitMs,
  };
}

// 読めた答えから、記録を決める。先頭のコミットが同じなら、初めて見た時刻と、上限が過ぎたことを引き継ぐ。変わっていれば、数え直す。
function nextEntry(
  entry: Entry | undefined,
  read: HeadChecks,
  now: number,
): Entry {
  const same = entry?.headSha === read.headSha;
  const progress = ciProgress(read);
  const limitMs = {
    running: CI_WAIT_CAP_MS,
    none: CI_REGISTER_GRACE_MS,
    finished: 0,
  }[progress];
  return {
    headSha: read.headSha,
    since: same ? entry.since : now,
    checkedAt: now,
    limitMs,
    capped: same && entry.capped,
    waiting: false,
  };
}

/**
 * レビューのタスクが、CI の終わりを待つかを決める記録を作る。
 *
 * 待ちの記録は、メモリにだけ持つ。サーバーを起こし直すと消えるので、待ちは、見張りが先頭のコミットを見つけた時刻から数え直す。
 *
 * @param deps `clock` は今の時刻。`read` は、PR の先頭のコミットのチェックを読む関数。
 * @returns 待ちを決める記録。
 */
export function createReviewCiWait(deps: {
  readonly clock: Clock;
  readonly read: ReadHeadChecks;
}): ReviewCiWait {
  const entries = new Map<string, Entry>();
  return {
    waits: async (workItemId) => {
      const now = deps.clock.now().getTime();
      const entry = entries.get(workItemId);
      // 読み直す間隔の内は、どの答えも使い回す。上限が過ぎたかだけを、時刻で確かめ直す。
      if (entry !== undefined && now - entry.checkedAt < CI_RECHECK_MS) {
        const next = aged(entry, now);
        entries.set(workItemId, next);
        return next.waiting;
      }
      const read = await deps.read(workItemId);
      if (read?.state !== undefined && read.state !== "open") {
        // 待たない答えも、読み直す間隔の内は使い回す。先頭を覚えないので、開き直されれば、待ちを数え直す。
        entries.set(workItemId, {
          headSha: null,
          since: now,
          checkedAt: now,
          limitMs: 0,
          capped: false,
          waiting: false,
        });
        return false;
      }
      const next = aged(
        read === undefined
          ? // 読めなかったときは、前の答えを続ける。前の記録がなければ、待たない。
            {
              headSha: null,
              since: now,
              limitMs: 0,
              capped: false,
              waiting: false,
              ...entry,
              checkedAt: now,
            }
          : nextEntry(entry, read, now),
        now,
      );
      entries.set(workItemId, next);
      return next.waiting;
    },
    settle: (workItemId) => {
      entries.delete(workItemId);
    },
    keepOnly: (workItemIds) => {
      for (const workItemId of entries.keys()) {
        if (!workItemIds.has(workItemId)) entries.delete(workItemId);
      }
    },
  };
}
