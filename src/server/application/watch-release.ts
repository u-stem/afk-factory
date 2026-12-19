import type { Updater } from "@/server/application/ports/updater";
import {
  nextUpdateStatus,
  type UpdateStatus,
} from "@/server/domain/update-status";

/** 新しい版の見張り。 */
export type ReleaseWatch = {
  /** 1回確かめて、状態を更新する。投げない。 */
  readonly run: () => Promise<void>;
  /** 今の状態。 */
  readonly status: () => UpdateStatus;
};

/**
 * 新しいリリースがあるかを見張るユースケースを作る。
 *
 * 状態はメモリにだけ置く。起動のたびに確かめ直すので、保存しない。
 * 確かめる口(`updater`)がなければ、確かめる相手がいないので、いつも「サービスではない」にする。
 * 確かめられなかったときは、前に見つけた新しいリリースを保つ(`nextUpdateStatus`)。
 * `isStopped` が真の間は、確かめた結果を捨てる。止める途中の子の失敗を、状態にしないため。
 *
 * @param deps `updater` は確かめる口。`isStopped` はサーバーを止めているか。
 * @returns 見張りの1回を流す関数と、今の状態を読む関数。
 */
export function createReleaseWatch(deps: {
  readonly updater: Updater | undefined;
  readonly isStopped: () => boolean;
}): ReleaseWatch {
  let status: UpdateStatus =
    deps.updater === undefined ? { kind: "not-service" } : { kind: "checking" };
  return {
    run: async () => {
      const { updater } = deps;
      if (updater === undefined) return;
      let outcome: Awaited<ReturnType<Updater["check"]>>;
      try {
        outcome = await updater.check();
      } catch {
        outcome = undefined;
      }
      if (deps.isStopped()) return;
      status = nextUpdateStatus(status, outcome ?? "failed");
    },
    status: () => status,
  };
}
