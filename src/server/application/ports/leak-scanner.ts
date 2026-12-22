import type {
  CommitLeakFinding,
  PrTextLeakFinding,
} from "@/server/domain/leak-findings";

/** 誤検出として通す行を置く、リポジトリ直下のファイル。人が既定のブランチに書く。走査は、`ignoreFrom` のコミットのものだけを読む。 */
export const LEAK_IGNORE_PATH = ".betterleaksignore";

/**
 * 走査の結果。
 *
 * `found` は1件以上見つかったこと。`failed` は走査を終えられなかったことで、`detail` がその理由。
 */
export type LeakScanResult<F> =
  | { readonly kind: "clean" }
  | { readonly kind: "found"; readonly findings: readonly F[] }
  | { readonly kind: "failed"; readonly detail: string };

/** 走査する範囲。 */
export type LeakScanInput = {
  /** GitHub の `owner/name`。先に複製してあること。 */
  readonly fullName: string;
  /** 範囲の起点のコミット。このコミットとそれより前は走査しない。 */
  readonly from: string;
  /**
   * 除外(`.betterleaksignore`)を読むコミット。
   *
   * 走査する範囲のコミットは、エージェントが書ける。
   * 除外は、エージェントが書いていないと言えるコミットから読む。
   * 範囲の中の除外を読むと、エージェントが自分で除外を足し、見つかる値を隠せるため。
   */
  readonly ignoreFrom: string;
  /** push するコミット。 */
  readonly to: string;
  /** 止める合図。合図が出たら走査を止め、`failed` を返す。 */
  readonly signal: AbortSignal;
};

/** 走査する PR の文。 */
export type LeakTextInput = {
  /** エージェントが書いた題。 */
  readonly title: string;
  /** エージェントが書いた本文。ファクトリーの記録を足す前のもの。 */
  readonly body: string;
  /** 止める合図。合図が出たら走査を止め、`failed` を返す。 */
  readonly signal: AbortSignal;
};

/** push する前に、コミットの差分とコミットオブジェクト全体と PR の題と本文を、秘密の値の走査にかける。 */
export interface LeakScanner {
  /**
   * 走査の道具を起動できるかを確かめる。
   *
   * 例外は投げない。起動できないか、時間までに終わらなければ、起動できないとみなす。
   *
   * @returns 起動できれば true。
   */
  available(): Promise<boolean>;
  /**
   * `from` の後から `to` までのコミットを、1つずつ走査する。差分と、コミットオブジェクト全体(メッセージ、作者、コミットした人、ほかのヘッダー)を走査する。
   *
   * 除外は、`ignoreFrom` のコミットの `.betterleaksignore` の行だけを使う。
   * それ以外のコミット、作業のフォルダ、複製の参照(置き換えを含む)にある除外、設定、行の注記は使わない。
   * コミットオブジェクトには除外を効かせない。その見つかったものは、オブジェクトの中の行で返す。
   * `from` と `ignoreFrom` と `to` は、コミットの SHA(16進数の40桁か64桁)で渡す。違えば `failed` を返す。
   * 失敗は `failed` で返す。`fullName` が `owner/name` の形でなければ、例外を投げる。
   *
   * @param input 走査する範囲。
   * @returns 走査の結果。
   */
  scan(input: LeakScanInput): Promise<LeakScanResult<CommitLeakFinding>>;
  /**
   * PR の題と本文を走査する。
   *
   * 除外と行の注記は効かせない。失敗は `failed` で返す。
   *
   * @param input 走査する文。
   * @returns 走査の結果。行は、題か本文の中の行。
   */
  scanText(input: LeakTextInput): Promise<LeakScanResult<PrTextLeakFinding>>;
}
