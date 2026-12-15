import type { DesignReading } from "@/server/domain/design";

/** エージェントに設計を書かせるときの、結果の形。 */
export type DesignFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、設計にする。
   *
   * 形(文字列と並び)が合わないか、要約か方針が空のときは、読めない(`invalid`)。
   * 長さか件数の上限を超えたときも、切らずに読めないとし、超えた欄を返す(`over_limit`)。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 設計か、読めなかった理由。
   */
  parse(value: unknown): DesignReading;
};
