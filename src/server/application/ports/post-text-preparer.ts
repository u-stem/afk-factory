import type { LocalNames } from "@/server/domain/local-names";

/** GitHub に書く文にした Markdown。 */
export type RewrittenMarkdown = {
  readonly text: string;
  /**
   * 書き換えが落ち着いたか。次のどれかなら偽。
   * - 書き換えを繰り返しても、読み直した結果が変わり続けた
   * - 閉じられない囲みか HTML が、後ろに書く文を巻き込む
   * - 宛先を含む語が、コードの外に残った
   * 偽の文は、GitHub に書かない。
   */
  readonly settled: boolean;
};

/**
 * エージェントが書いた Markdown を、GitHub に書く文にする port。
 *
 * 文を CommonMark と GFM の規則で木に読むので、実装は外部のパッケージを使う。
 * 書き換えの決まりは、`docs/factory/pipeline.md` の「レビューの投稿」の本文の項にある。
 */
export type PostTextPreparer = {
  /**
   * エージェントが書いた Markdown を、GitHub に書く文にする。
   *
   * 長さは切らない。書き換えた後に、この Mac の名前が残っていないかは、呼ぶ側が確かめる。
   *
   * @param text エージェントが書いた Markdown。
   * @param names この Mac の名前。
   * @param mode `block` は、複数の行。`inline` は、題や箇条書きの1項目のように、行の途中に置く1行の文。
   * @returns GitHub に書く Markdown と、書き換えが落ち着いたか。落ち着かなかった文は、書かない。
   */
  prepare(
    text: string,
    names: LocalNames,
    mode?: "block" | "inline",
  ): RewrittenMarkdown;

  /**
   * Markdown に、通知の宛先になりうる `@名前` が、コードの外に残っているかを答える。
   *
   * 組み立てた全文を、もう一度読んで確かめる。書き換えと、GitHub の読み方が食い違うときの、最後の網である。
   *
   * @param markdown 確かめる Markdown。
   * @param ignoredLines 数えない行。ファクトリーが、呼びかけるために書く行。
   */
  containsMention(markdown: string, ignoredLines?: readonly string[]): boolean;
};
