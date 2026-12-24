import type { PrePrFindingDraft } from "@/server/domain/pre-pr-review-fix";
import type { ReviewFinding } from "@/server/domain/pull-request-review";

/** エージェントに、PR 前のレビューの指摘ごとの答えを書かせるときの、結果の形。 */
export type FindingAnswersFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * 答えの番号は、送った指摘の番号(1 から指摘の数)と、過不足なく同じで、1つの番号に1つであることを求める。
   * 指摘の印と深さに合わない答え(`answerFits`)は、断る。理由は、空でなく、長さの上限に収まっていること。
   * 理由の制御文字と見えない書式の文字は、除く。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @param findings 答えを求めた指摘の、印と確かめた深さ。指摘の番号の順。
   * @returns 番号の順に並べた答え。形が合わないか、番号が過不足なく揃わなければ undefined。
   */
  parse(
    value: unknown,
    findings: readonly Pick<ReviewFinding, "label" | "depth">[],
  ): readonly PrePrFindingDraft[] | undefined;
};
