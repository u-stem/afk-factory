import type { DesignOverview } from "@/server/domain/design-overview";

/** エージェントに、設計を図解にさせるときの、結果の形。 */
export type DesignOverviewFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 図解。形が合わないか、件数と長さの上限を超えるか、余計な項目があれば undefined。
   */
  parse(value: unknown): DesignOverview | undefined;
};
