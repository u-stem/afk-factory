import type { DependencyUpdateCheck } from "@/server/domain/dependency-update-facts";
import type { NameUses } from "@/server/domain/name-uses";
import type { OriginRequest } from "@/server/domain/origin-request";

/**
 * レビューの準備でファクトリーが集め、読む段階の頼みに足す事実。種類ごとに1つの欄を持つ。
 *
 * どの種類も、当てはまらなければ null で、頼みに何も足さない。
 * 集めるのは `collectReviewFacts`、頼みの行にするのは `reviewPrompt` である。種類を足すときは、欄と、その2つを足す。
 */
export type ReviewFacts = {
  /**
   * PR が版を変えた直接の依存について、ファクトリーが調べた事実。
   *
   * 版を変えた依存がないときと、変更の範囲を決められなかったときは null である。
   * 再開した実行は、レジストリに問い合わせず、手元の複製から分かることだけを持つ。
   */
  readonly dependencyUpdates: DependencyUpdateCheck | null;
  /**
   * PR を作った作業項目の、元の依頼。
   *
   * ファクトリーの記録で、PR を作った作業項目が決まらないときは null である。
   */
  readonly originRequest: OriginRequest | null;
  /**
   * PR が変えた宣言の名前を、PR が触れていないファイルで使っている場所。
   *
   * 使っている場所がないときと、変更の範囲を決められなかったときは null である。
   */
  readonly nameUses: NameUses | null;
};
