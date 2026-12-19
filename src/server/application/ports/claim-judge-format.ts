import type { JudgedClaim } from "@/server/domain/pr-claim-check";

/** エージェントに、PR の本文の主張を記録と照らして挙げさせるときの、結果の形。 */
export type ClaimJudgeFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 挙げた主張。答えた順。形が合わないか、件数と長さの上限を超えるか、余計な項目があれば undefined。
   */
  parse(value: unknown): readonly JudgedClaim[] | undefined;
};
