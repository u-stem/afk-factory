import type {
  InternalErrorSource,
  OTHER_INTERNAL_ERROR,
} from "@/server/domain/internal-error";

/** 期間の内部エラーの、場所と種類の1組の件数。 */
export type InternalErrorCount = {
  /** 起きた場所。知らない名前の行は `OTHER_INTERNAL_ERROR` にまとめる。 */
  readonly source: InternalErrorSource | typeof OTHER_INTERNAL_ERROR;
  /** 種類。形の合わない行は `OTHER_INTERNAL_ERROR` にまとめる。 */
  readonly kind: string;
  readonly count: number;
};

/**
 * 内部エラーの件数の保存先。1時間ごとに、場所と種類でまとめて持つ。
 *
 * 例外と、その文は受け取らない。残してよいのは、時刻、場所、種類だけである。
 */
export interface InternalErrorStore {
  /**
   * この記録を始めた時刻を残す。すでに残っていれば、変えない。
   *
   * @param at この版の最初の起動の時刻。
   */
  beginRecording(at: Date): void;
  /**
   * 記録が揃っている始まりの時刻を読む。
   *
   * @returns 時刻。まだ始めていなければ null。
   */
  recordedSince(): Date | null;
  /**
   * 内部エラーを1件足す。
   *
   * 1時間の1つの場所につき、種類は `INTERNAL_ERROR_KIND_LIMIT` までで、超えた種類は `OTHER_INTERNAL_ERROR` に足す。
   *
   * @param error 起きた時刻と、場所と、種類。種類は `errorKind` か `RETURNED_FAILURES` の値。形が合わなければ `OTHER_INTERNAL_ERROR` に足す。
   * @throws 書けなかったとき。
   */
  add(error: {
    readonly at: Date;
    readonly source: InternalErrorSource;
    readonly kind: string;
  }): void;
  /**
   * 期間の件数を、場所と種類ごとに読む。
   *
   * 区切りの始まりが期間に入る行を数える。期間の端は、区切りの境(正時)に合わせて渡す。
   *
   * @param period `since` は始まり(含む)、`until` は終わり(含まない)。null なら、その端を置かない。
   * @returns 件数の多い順。同じ件数なら、場所、種類の名前の順。
   */
  countIn(period: {
    readonly since: Date | null;
    readonly until: Date | null;
  }): readonly InternalErrorCount[];
  /**
   * 境より前の件数を消し、同じトランザクションで、記録が揃っている始まりを境まで進める。
   *
   * @param threshold 境の時刻(UTC のミリ秒)。これより前に始まった区切りを消す。
   * @returns 消した行の数。
   */
  purgeBefore(threshold: number): number;
}
