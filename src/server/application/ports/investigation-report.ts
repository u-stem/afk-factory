import type { InvestigationReport } from "@/server/domain/investigation";

/** エージェントに調査報告を書かせるときの、結果の形。 */
export type InvestigationReportFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、上限に収めた報告にする。
   *
   * 形(文字列と並び)が合わないか、結論が空のときだけ、読めないとする。長さと件数の上限は、断らずに切る。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 上限に収めた報告。読めなければ undefined。
   */
  parse(value: unknown): InvestigationReport | undefined;
};
