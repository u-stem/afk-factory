/** エージェントに、作業項目の文の足りない点を挙げさせるときの、結果の形。 */
export type ReadinessFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 足りない点の文。重要な順で、前後の空白を除いてある。形が合わないか、数と長さの上限を超えるか、空の文があれば undefined。
   */
  parse(value: unknown): readonly string[] | undefined;
};
