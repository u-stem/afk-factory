import type { ChangeRequestReplyKind } from "@/server/domain/change-request";

/** エージェントが、依頼の中身1件に返した答え。 */
export type EntryReplyDraft = {
  /** 答える中身の番号。1 から数える。 */
  readonly entry: number;
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
};

/** エージェントに、依頼の中身ごとの答えを書かせるときの、結果の形。 */
export type EntryRepliesFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * 答えの番号は、送った中身の番号(1 から `entryCount`)と、過不足なく同じで、1つの番号に1つであることを求める。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @param entryCount 答えを求めた中身の数。
   * @returns 番号の順に並べた答え。形が合わないか、番号が過不足なく揃わなければ undefined。
   */
  parse(
    value: unknown,
    entryCount: number,
  ): readonly EntryReplyDraft[] | undefined;
};
