/** PR の題と本文。 */
export type PrText = { readonly title: string; readonly body: string };

/** エージェントに PR の題と本文を書かせるときの、結果の形。 */
export type PrTextFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読めた題と本文。形が合わないか、題が空なら undefined。
   */
  parse(value: unknown): PrText | undefined;
};
