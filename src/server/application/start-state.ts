import type {
  StartIdleReason,
  StartNextResult,
} from "@/server/application/start-next-work-item";

/** 最後の着手の確かめの結果を、メモリに持つ。サーバーを起こし直すと消える。 */
export type StartState = {
  record(result: StartNextResult): void;
  /** 最後の確かめが着手しなかったときの理由。まだ確かめていないか、最後に着手したなら null。 */
  lastIdleReason(): StartIdleReason | null;
};

/**
 * 空の、着手の結果の置き場を作る。
 *
 * @returns 着手のユースケースが記録し、ファクトリーの状態のユースケースが読む置き場。
 */
export function createStartState(): StartState {
  let last: StartNextResult | null = null;
  return {
    record: (result) => {
      last = result;
    },
    lastIdleReason: () => (last !== null && "idle" in last ? last.idle : null),
  };
}
