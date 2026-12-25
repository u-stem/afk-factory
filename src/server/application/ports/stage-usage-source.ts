import type { LimitedStage } from "@/server/domain/stage-limits";

/** 工程が1回動いた記録。 */
export type StageUsageRecord = {
  /** 使った金額(米ドル)。 */
  readonly costUsd: number;
  /** 使った時間(ミリ秒)。 */
  readonly activeMs: number;
  /** 工程の上限で止まったか。1回の実行の上限か、その残りで止まったものは含めない。 */
  readonly stoppedAtLimit: boolean;
};

/** 工程ごとの実績の読み出し。 */
export type StageUsageSource = {
  /**
   * 工程の記録を、実行の新しい順に読む。
   *
   * 金額も時間も使わなかった記録(見送りなど)は、数に入れずに飛ばす。
   *
   * @param stage 工程。
   * @param limit 読む件数の上限。
   * @returns 記録の並び。1件もなければ空。
   */
  readonly listRecent: (
    stage: LimitedStage,
    limit: number,
  ) => readonly StageUsageRecord[];
};
