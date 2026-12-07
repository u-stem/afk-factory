import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import {
  type DraftUsage,
  interruptionPlan,
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

type InterruptDeps = {
  readonly preparations: Pick<PreparationRecords, "list" | "add" | "update">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
};

/**
 * 途中で止まった案作りを捨て、同じきっかけの順番待ちの試みを足す。
 *
 * 直前に続く捨てた試みが上限(`MAX_AUTO_RESTARTS`)に達していれば、捨てずに失敗(`interrupted`)にする。
 * 止まった試みが、もう案作りの状態でなければ(ほかの操作が先に書いた)、何もしない。
 *
 * @param deps 準備の保存先、時刻、ID。
 * @param preparation 止まった試み。
 * @param used 止まるまでに使った分。
 * @param reason 止まった理由の、短い英語の文。捨てた試みでも `failureDetail` に書く。
 */
export function interruptDraft(
  deps: InterruptDeps,
  preparation: Preparation,
  used: DraftUsage,
  reason: string,
): void {
  const now = deps.clock.now();
  const ended = { ...used, finishedAt: now, updatedAt: now };
  if (interruptionPlan(preparation, deps.preparations.list()) === "fail") {
    deps.preparations.update(preparation.id, "drafting", {
      state: "failed",
      failureKind: "interrupted",
      failureDetail: reason,
      ...ended,
    });
    return;
  }
  const discarded = deps.preparations.update(preparation.id, "drafting", {
    state: "discarded",
    failureDetail: reason,
    ...ended,
  });
  if (!discarded) return;
  deps.preparations.add(
    newAttempt({
      id: deps.ids.generate(),
      repository: preparation,
      trigger: preparation.trigger,
      baseSha: null,
      now,
    }),
  );
}

/**
 * サーバーが止まって途中になった案作りを、起動のときに捨てる関数を作る。
 *
 * 捨てるのは、動き始めていた(`baseSha` のある)案作りだけである。順番待ちの試みは、そのまま残す。
 * 止まるまでに使った分は、試みに書いてあった値を残す。
 *
 * @param deps 準備の保存先、時刻、ID。
 * @returns 捨てた(か失敗にした)試みの数を返す関数。見張りを始める前に1回呼ぶ。
 */
export function createDiscardInterruptedDrafts(
  deps: InterruptDeps,
): () => number {
  return () => {
    const started = deps.preparations
      .list()
      .filter((row) => row.state === "drafting" && row.baseSha !== null);
    for (const row of started) {
      interruptDraft(
        deps,
        row,
        {
          sessionId: row.sessionId,
          costUsd: row.costUsd,
          activeMs: row.activeMs,
        },
        "the server stopped",
      );
    }
    return started.length;
  };
}
