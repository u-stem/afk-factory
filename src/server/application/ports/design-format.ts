import type { DesignReading } from "@/server/domain/design";
import type { SplitContext } from "@/server/domain/work-item-split";

/** エージェントに設計を書かせるときの、結果の形。 */
export type DesignFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読み、設計にする。
   *
   * 形(文字列と並び)が合わないか、要約か方針が空のときは、読めない(`invalid`)。
   * 長さか件数の上限を超えたときも、切らずに読めないとし、超えた欄を返す(`over_limit`)。
   * 分ける案の組み立てが合わないか、サブタスクも分けない理由もないときは、理由を持たせて読めないとする(`invalid` の `problem`)。
   * 影響の範囲が空か、考えていない節があるときも、同じである。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @param context 分ける案を確かめる文脈。分けてよいかと、承認した要件の受け入れ条件の件数。
   * @returns 設計か、読めなかった理由。
   */
  parse(value: unknown, context: SplitContext): DesignReading;
};
