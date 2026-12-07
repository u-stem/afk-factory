import type { Clock } from "@/server/application/ports/clock";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import {
  type CleanUpDeps,
  cleanUpVerification,
} from "@/server/application/verify-preparation";

/** 起動のときに戻した確かめの数と、その片付けの終わり。 */
type InterruptedVerifications = {
  readonly returned: number;
  /** worktree と確かめの場所を消し終えると解ける。消せなくても拒まない(`onError` で知らせる)。 */
  readonly cleaned: Promise<void>;
};

/**
 * サーバーが止まって途中になった確かめを、起動のときに承認待ちへ戻す関数を作る。
 *
 * 確かめの状態の試みを、知らせ `interrupted` で承認待ちへ戻し、版を1つ上げる。承認した設定は残す。
 * 状態は、呼んだときにすぐ書く。片付けは git の錠を通すので、終わりを `cleaned` で返す。
 * 確かめの順番待ちの試みは、そのまま残す。
 *
 * @param deps リポジトリの準備の保存先、git、git の錠、確かめの場所、時刻、片付けの失敗の記録先。
 * @returns 戻した数と片付けの終わりを返す関数。見張りを始める前に1回呼ぶ。
 */
export function createInterruptVerifications(
  deps: CleanUpDeps & {
    readonly preparations: Pick<PreparationRecords, "list" | "update">;
    readonly clock: Clock;
  },
): () => InterruptedVerifications {
  return () => {
    const now = deps.clock.now();
    const interrupted = deps.preparations
      .list()
      .filter((row) => row.state === "verifying");
    for (const row of interrupted) {
      deps.preparations.update(row.id, "verifying", {
        state: "awaiting_approval",
        version: row.version + 1,
        notice: { kind: "interrupted" },
        updatedAt: now,
      });
    }
    const cleanUp = async () => {
      for (const row of interrupted) await cleanUpVerification(deps, row);
    };
    return { returned: interrupted.length, cleaned: cleanUp() };
  };
}
