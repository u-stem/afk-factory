import type { LaunchModels } from "@/server/domain/run-launch";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 指示の見直しを知らせるための、起動のモデルの記録と、知らせ済みのモデルの名前の保存先。 */
export interface ModelReviewStore {
  /**
   * すべての実行の起動から、モデルの組を、重ねずに返す。
   *
   * 並びは、その組の起動が最初に記録された順にする。
   */
  listLaunchModels(): readonly LaunchModels[];

  /** 知らせ済みのモデルの名前を、すべて返す。 */
  listReviewed(): readonly string[];

  /**
   * モデルの名前を知らせ済みにし、見直しの作業項目を足す。1つのトランザクションで書く。
   *
   * 名前が既に知らせ済みなら、項目も足さない。
   * 名前を記録した時刻は、作業項目の登録日時と同じにする。
   *
   * @param input 足す作業項目(状態と入口は決めてある)と、モデルの名前。
   * @returns 足したら true。名前が既に知らせ済みなら false。
   */
  add(input: { readonly item: NewWorkItem; readonly model: string }): boolean;
}
