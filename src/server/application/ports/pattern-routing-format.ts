import type { PatternFindings } from "@/server/domain/pattern-routing";

/** エージェントが答えた、パターンの判断。 */
export type PatternRoutingAnswer = {
  readonly findings: PatternFindings;
  /** 文が、不具合の報告か。パターンではなく、タスクの種別を決めるのに使う(`judgedKindOf`)。 */
  readonly defectReport: boolean;
  /** 判断の理由。エージェントが書いた、1行の信頼しない文。書かなかったか、整えた後に空になれば null。 */
  readonly reason: string | null;
};

/** エージェントに、タスクの文から4つの所見と、不具合の報告かを答えさせるときの、結果の形。 */
export type PatternRoutingFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読んだ答え。理由は、見えない文字を除き、1行にして、上限で切ってある。形が合わなければ undefined。
   */
  parse(value: unknown): PatternRoutingAnswer | undefined;
};
