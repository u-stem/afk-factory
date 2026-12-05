import type { LeakFinding } from "@/server/domain/leak-findings";

/** 誤検出として通す行を置く、リポジトリ直下のファイル。人が既定のブランチに書く。 */
export const LEAK_IGNORE_PATH = ".gitleaksignore";

/**
 * 走査の結果。
 *
 * `found` は1件以上見つかったこと。`failed` は走査を終えられなかったことで、`detail` がその理由。
 */
export type LeakScanResult =
  | { readonly kind: "clean" }
  | { readonly kind: "found"; readonly findings: readonly LeakFinding[] }
  | { readonly kind: "failed"; readonly detail: string };

/** 走査する範囲と、走査の除外。 */
export type LeakScanInput = {
  /** GitHub の `owner/name`。先に複製してあること。 */
  readonly fullName: string;
  /** 着手のコミット。このコミットとそれより前は走査しない。 */
  readonly from: string;
  /** push するコミット。 */
  readonly to: string;
  /** 誤検出として通す行を書いたファイルの文面。なければ undefined。 */
  readonly ignoreFile: string | undefined;
  /** 止める合図。合図が出たら走査を止め、`failed` を返す。 */
  readonly signal: AbortSignal;
};

/** push する前に、コミットの差分を、秘密の値の走査にかける。 */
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
   * `from` の後から `to` までのコミットを、1つずつ走査する。
   *
   * 除外は、渡した `ignoreFile` の行だけを使う。リポジトリとエージェントが置いた設定、除外、行の注記は使わない。
   * 失敗は `failed` で返す。`fullName` が `owner/name` の形でなければ、例外を投げる。
   *
   * @param input 走査する範囲と、走査の除外。
   * @returns 走査の結果。
   */
  scan(input: LeakScanInput): Promise<LeakScanResult>;
}
