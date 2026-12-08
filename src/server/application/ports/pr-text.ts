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

/**
 * 初期設定の項目の PR の題と本文に、エージェントが挙げた、人に判断してほしい点と、入れなかったコマンドを足したもの。
 *
 * 足した2つは、エージェントの言い分で、ファクトリーは確かめていない。
 */
export type SetupPrText = PrText & {
  /** 人に判断してほしい点。 */
  readonly reviewPoints: readonly string[];
  /** 設定に入れなかったコマンドと、入れなかった理由。 */
  readonly excluded: readonly {
    readonly run: string;
    readonly reason: string;
  }[];
};

/** エージェントに初期設定の PR の文を書かせるときの、結果の形。 */
export type SetupPrTextFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読めた文。形が合わないか、題が空なら undefined。
   */
  parse(value: unknown): SetupPrText | undefined;
};
