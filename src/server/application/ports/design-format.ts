import type { Design } from "@/server/domain/design";

/** エージェントに設計を書かせるときの、結果の形。 */
export type DesignFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、上限に収めた設計にする。
   *
   * 形(文字列と並び)が合わないか、要約か方針が空のときだけ、読めないとする。長さと件数の上限は、断らずに切る。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 上限に収めた設計。読めなければ undefined。
   */
  parse(value: unknown): Design | undefined;
};
