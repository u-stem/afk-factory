import type {
  ReviewReport,
  ReviewReportFacts,
  ReviewTriage,
} from "@/server/domain/pull-request-review";

/** エージェントにレビュー報告を書かせるときの、結果の形。 */
export type ReviewReportFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、上限に収めた報告にする。
   *
   * 形(文字列と並び)が合わないか、概要が空のときだけ、読めないとする。長さと件数の上限は、断らずに切る。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @param facts ファクトリーが決めた、報告の事実。
   * @returns 上限に収めた報告。読めなければ undefined。
   */
  parse(value: unknown, facts: ReviewReportFacts): ReviewReport | undefined;
};

/** エージェントに、コードを動かしてよいかを答えさせるときの、結果の形。 */
export type ReviewTriageFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、判断にする。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 判断。形が合わなければ undefined。
   */
  parse(value: unknown): ReviewTriage | undefined;
};
