import type { CiDiagnosisAnswer } from "@/server/domain/ci-failure-cause";

/** エージェントに、失敗したジョブごとの原因を答えさせるときの、結果の形。 */
export type CiDiagnosisFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読んだ答え。形が合わなければ undefined。
   */
  parse(value: unknown): readonly CiDiagnosisAnswer[] | undefined;
};
