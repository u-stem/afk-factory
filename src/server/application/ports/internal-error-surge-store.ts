import type { InternalErrorSurge } from "@/server/domain/internal-error-surge";

/** 内部エラーの急増の記録の保存先。1つの急増につき1行である。 */
export interface InternalErrorSurgeStore {
  /**
   * 続いている急増を読む。
   *
   * @returns 急増。続いていなければ null。
   */
  open(): InternalErrorSurge | null;
  /**
   * 続いている急増と、ある時刻より後に終わった急増を読む。
   *
   * @param at 境の時刻(UTC のミリ秒)。
   * @returns 始まりの古い順。
   */
  listSince(at: number): readonly InternalErrorSurge[];
  /**
   * 急増を始める。
   *
   * @param surge 急増と決めた時刻と、始まりの境。
   * @throws 続いている急増がすでにあるとき。
   */
  start(surge: Pick<InternalErrorSurge, "startedAt" | "threshold">): void;
  /**
   * 続いている急増を終える。なければ、何もしない。
   *
   * @param at 収まったと決めた時刻。
   */
  end(at: Date): void;
  /**
   * 境より前に終わった急増を消す。続いている急増は、古くても消さない。
   *
   * @param threshold 境の時刻(UTC のミリ秒)。
   * @returns 消した行の数。
   */
  purgeBefore(threshold: number): number;
}
