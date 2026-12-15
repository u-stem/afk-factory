import type { Requirements } from "@/server/domain/requirements";

/** エージェントに要件を書かせるときの、結果の形。 */
export type RequirementsFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、上限に収めた要件にする。
   *
   * 形(文字列と並び)が合わないか、要約が空か、受け入れ条件が1件もないときだけ、読めないとする。長さと件数の上限は、断らずに切る。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 上限に収めた要件。読めなければ undefined。
   */
  parse(value: unknown): Requirements | undefined;
};
