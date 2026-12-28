import type {
  CiRepair,
  CiRepairStore,
} from "@/server/application/ports/ci-repair-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { PullRequestCi } from "@/server/application/pull-request-ci";
import { isOpenCiRepair } from "@/server/domain/ci-repair";

/**
 * PR の、CI の失敗を、新しい順に返す。
 *
 * @param originRunId PR を作った実行の ID。
 */
export type CiRepairsOf = (originRunId: string) => readonly CiRepair[];

/**
 * PR の、CI の失敗を読む関数を作る。
 *
 * 値が正しくない行は、`onError` に渡して、ないものとする。1行の誤りで、タスクの詳細と状態の読み出し全体を止めないため。
 *
 * @param deps 失敗の保存先と、例外の渡し先。
 */
export function createCiRepairsOf(deps: {
  readonly ciRepairs: Pick<CiRepairStore, "listByOrigin">;
  readonly onError: (error: unknown) => void;
}): CiRepairsOf {
  return (originRunId) =>
    deps.ciRepairs.listByOrigin(originRunId).flatMap((read) => {
      if (read.kind === "repair") return [read.repair];
      deps.onError(read.error);
      return [];
    });
}

/** まだ片づいていない CI の失敗と、その先頭の CI が、今動いているか。人が流し直した CI も、動いているに入る。 */
export type CurrentCiFailure = CiRepair & { readonly ciRunning: boolean };

/**
 * 確認待ちの PR の、まだ片づいていない CI の失敗を返す。なければ undefined。
 *
 * @param originRunId PR を作った実行の ID。
 */
export type CurrentCiRepair = (
  originRunId: string,
) => CurrentCiFailure | undefined;

/**
 * 確認待ちの PR の、まだ片づいていない CI の失敗を1つ選ぶ関数を作る。
 *
 * 見張り、PR の待ち、人の出番が、この1つの関数を使う。始める失敗と、知らせる失敗と、待っていると言う失敗を、食い違わせないため。
 * 失敗を見つけた後に始めた実行が push していれば、その失敗は前の先頭のものである。次の取り込みが先頭の替わりを書くまでの間、古い失敗を知らせない。
 *
 * @param deps 失敗を読む関数と、push の記録と、CI の進み具合の置き場。
 */
export function createCurrentCiRepair(deps: {
  readonly ciRepairsOf: CiRepairsOf;
  readonly runs: Pick<RunRepository, "pushedSince">;
  readonly ci: Pick<PullRequestCi, "isRunning">;
}): CurrentCiRepair {
  return (originRunId) => {
    const open = deps
      .ciRepairsOf(originRunId)
      .find(({ state }) => isOpenCiRepair(state));
    return open === undefined ||
      deps.runs.pushedSince(originRunId, open.detectedAt)
      ? undefined
      : { ...open, ciRunning: deps.ci.isRunning(originRunId, open.headSha) };
  };
}
