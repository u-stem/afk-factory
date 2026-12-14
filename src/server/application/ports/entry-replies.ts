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
  /**
   * 更新した PR の本文(`prBody`)だけを書かせるときの、結果の形の JSON Schema の文字列。
   *
   * 答えを保存済みの実行(一時停止から再開した実行)が、本文だけを頼むときに使う。`parsePrBody` で読める。
   */
  readonly prBodyJsonSchema: string;
  /**
   * エージェントの結果から、更新した PR の本文(`prBody`)を読む。
   *
   * 答えの形(`parse`)とは別に読む。本文の形が合わなくても、答えは受ける。
   * 末尾の空白は除く。前の空白は、字下げかもしれないので残す。長さは確かめない。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 本文。省かれたか、文字列でないか、空白だけなら undefined。
   */
  parsePrBody(value: unknown): string | undefined;
};
