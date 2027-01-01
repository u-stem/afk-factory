import type { UnseenScreen } from "@/server/domain/screen-look";

/** エージェントに、最後のコードで見ていない画面を挙げさせるときの、結果の形。 */
export type UnseenScreensFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 挙げた画面。残っていなければ空の並び。形が合わなければ undefined。
   */
  parse(value: unknown): readonly UnseenScreen[] | undefined;
};
