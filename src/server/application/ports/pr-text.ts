import type { PrOmission } from "@/server/domain/pr-omissions";
import type { FailureKind } from "@/server/domain/run";

/** PR の題と本文。 */
export type PrText = { readonly title: string; readonly body: string };

/**
 * 実装の PR の題と本文に、エージェントが挙げた、頼まれた範囲で入れなかった部分を足したもの。
 *
 * 入れなかった部分は、エージェントの言い分で、ファクトリーは確かめていない。
 */
export type ImplementationPrText = PrText & {
  /** 頼まれた範囲で入れなかった部分。答えになかったか、読めなかったときは、持たない。 */
  readonly omitted?: readonly PrOmission[];
};

/**
 * PR の文を書く段が、実行の上限に達して書けなかったときの、上限の種類。
 *
 * - `budget_exceeded`: 金額の上限
 * - `time_exceeded`: 時間の上限
 */
export type PrTextLimit = Extract<
  FailureKind,
  "budget_exceeded" | "time_exceeded"
>;

/**
 * PR の題と本文に、書く段が上限に達して、ファクトリーが代わりに置いた文であることを添えたもの。
 *
 * 上限に達していなければ、`limit` はない。
 */
export type WrittenPrText = PrText & {
  /** PR の文を書く段が達した上限。あれば、題と本文は、エージェントが書いたものではない。 */
  readonly limit?: PrTextLimit;
  /**
   * `limit` があるときの、作業の最後の文を省いた本文。
   *
   * 本文が秘密の値の走査に引っかかったときに、作業を失わず、この本文で PR を作るために持つ。
   */
  readonly bodyWithoutMessage?: string;
  /**
   * 本文の主張の確かめが読む、エージェントが書いた部分。
   *
   * 本文が、ファクトリーが足した節を含むとき(初期設定の PR)だけ持つ。省くと、本文の全体を、エージェントの文として読む。
   */
  readonly claimText?: string;
  /**
   * 元の Issue を閉じずに、参照だけをするか。
   *
   * 頼まれた部分を、エージェントが入れなかったか、入れなかった部分を読めなかったとき(実装の PR)に true にする(`closesIssue`)。省くと、Issue を閉じる。
   */
  readonly keepsIssueOpen?: boolean;
};

/** エージェントに PR の題と本文を書かせるときの、結果の形。 */
export type PrTextFormat = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読めた題と本文と、入れなかった部分。題と本文の形が合わないか、題が空なら undefined。
   */
  parse(value: unknown): ImplementationPrText | undefined;
  /**
   * エージェントの最後の文から、題と本文を読む。`jsonSchema` を渡さずに、文字列で答えさせた起動の結果を読む。
   *
   * @param text `AgentOutcome` の `resultText`。エージェントが書いた信頼しない文で、頼んだ形でないことがある。
   * @returns 読めた題と本文と、入れなかった部分。決まった形でないか、題が空なら undefined。
   */
  parseText(text: string): ImplementationPrText | undefined;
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
  /**
   * エージェントの最後の文から、題と本文と2つの欄を読む。`json` の囲み1つで答えさせた起動の結果を読む。
   *
   * @param text `AgentOutcome` の `resultText`。エージェントが書いた信頼しない文で、頼んだ形でないことがある。
   * @returns 読めた文。決まった形でないか、題が空か、上限を超えていれば undefined。
   */
  parseText(text: string): SetupPrText | undefined;
};
