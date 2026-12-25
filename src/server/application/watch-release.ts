import { createFailureNotes } from "@/server/application/failure-notes";
import type { Clock } from "@/server/application/ports/clock";
import type { Updater } from "@/server/application/ports/updater";
import {
  nextUpdateCheckDelayMs,
  nextUpdateStatus,
  type UpdateStatus,
} from "@/server/domain/update-status";

/** 新しい版の見張り。 */
export type ReleaseWatch = {
  /** 確かめる時刻なら、1回確かめて、状態を更新する。まだなら、何もしない。投げない。 */
  readonly run: () => Promise<void>;
  /** 今の状態。 */
  readonly status: () => UpdateStatus;
  /** 次に呼ばれたときに、確かめる時刻を待たずに確かめる。更新が終わった後に、古い結果を出し続けないため。 */
  readonly recheck: () => void;
};

/**
 * 新しいリリースがあるかを見張るユースケースを作る。
 *
 * 状態はメモリにだけ置く。起動のたびに確かめ直すので、保存しない。
 * 確かめる口(`updater`)がなければ、確かめる相手がいないので、いつも「サービスではない」にする。
 * 確かめられなかったときは、前に見つけた新しいリリースを保つ(`nextUpdateStatus`)。
 * `isStopped` が真の間は、確かめた結果を捨てる。止める途中の子の失敗を、状態にしないため。
 * 呼ばれる間隔は、確かめる間隔より短くてよい。確かめる時刻(`nextUpdateCheckDelayMs`)が来るまでは、何もしない。
 *
 * @param deps `updater` は確かめる口。`clock` は確かめる時刻を決める時計。`serverCommit` はこのサーバーの版のコミット。`isStopped` はサーバーを止めているか。`log` は、確かめが投げたときの英語の1行を渡す。
 * @returns 見張りの1回を流す関数と、今の状態を読む関数。
 */
export function createReleaseWatch(deps: {
  readonly updater: Updater | undefined;
  readonly clock: Clock;
  /** このサーバーが動かしている版のコミット。分からなければ null。チェックアウトの位置と比べる。 */
  readonly serverCommit: string | null;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  /** 投げられた失敗のたびに、投げられた値を渡す先。同じ失敗のログを抑えた回でも渡す(`createFailureNotes`)。 */
  readonly onFailure: (error: unknown) => void;
}): ReleaseWatch {
  // 確かめが投げたことの記録。`check` は、確かめられないときは undefined を返すので、投げるのは想定外である。
  const failures = createFailureNotes(deps.log, deps.onFailure);
  let status: UpdateStatus =
    deps.updater === undefined ? { kind: "not-service" } : { kind: "checking" };
  // 次に確かめる時刻(ミリ秒)と、続けて確かめられなかった回数。
  let nextCheckAtMs = 0;
  let failuresInARow = 0;
  return {
    run: async () => {
      const { updater } = deps;
      if (updater === undefined) return;
      if (deps.clock.now().getTime() < nextCheckAtMs) return;
      const outcome = await failures.guard(
        "check",
        "Failed to check for a new release",
        () => updater.check(),
        undefined,
      );
      if (deps.isStopped()) return;
      failuresInARow = outcome === undefined ? failuresInARow + 1 : 0;
      nextCheckAtMs =
        deps.clock.now().getTime() + nextUpdateCheckDelayMs(failuresInARow);
      status = nextUpdateStatus(status, outcome ?? "failed", deps.serverCommit);
    },
    status: () => status,
    recheck: () => {
      nextCheckAtMs = 0;
    },
  };
}
