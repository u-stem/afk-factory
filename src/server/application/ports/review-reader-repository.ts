import type { Coordination } from "@/server/domain/review-coordination";
import type {
  PlannedReader,
  ReviewReader,
} from "@/server/domain/review-readers";

/** レビューした実行と、検証済みのコミットの組。 */
export type ReviewedHead = {
  readonly runId: string;
  readonly headSha: string;
};

/** まとめ役の記録。 */
export type CoordinationRecord = {
  readonly coordination: Coordination;
  readonly costUsd: number;
  readonly activeMs: number;
};

/** PR 前のレビューの、読み手とまとめ役の記録の保存先。 */
export interface ReviewReaderRepository {
  /**
   * 割り振りを足す。1人目を起こす前に書く。一時停止の後に、同じ割り振りで続けるためである。
   *
   * @param at 実行とコミット。同じ組の割り振りは、足せない。
   * @param readers 読み手ごとの観点。起こす順に並べる。
   * @param createdAt 決めた時刻。
   */
  plan(
    at: ReviewedHead,
    readers: readonly PlannedReader["aspects"][],
    createdAt: Date,
  ): void;
  /** 読み手の結果を書く。割り振りにない読み手は、書けない。 */
  finish(at: ReviewedHead, reader: ReviewReader): void;
  /**
   * 読み手を、起こす順に返す。まだ終えていない読み手は、`planned` である。
   *
   * 読み戻せない行は、終えられなかった読み手(`unreadable_record`)として返す。
   *
   * @returns 割り振りがなければ空。
   */
  list(at: ReviewedHead): readonly (PlannedReader | ReviewReader)[];
  /** まとめ役の結果を書く。同じ組の行は、置き換える。 */
  saveCoordination(at: ReviewedHead, record: CoordinationRecord): void;
  /** まとめ役の結果を返す。起こす必要がなかったか、まだなら undefined。 */
  findCoordination(at: ReviewedHead): CoordinationRecord | undefined;
}
