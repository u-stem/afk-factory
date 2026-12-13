/**
 * 文の続きや1行で立つ、テキストのリンクの class。いつも下線を引く。
 *
 * 乗せたときだけ下線を出すと、文と同じ太さと大きさのリンクは、ただの文に見える。
 * ファクトリーの知らせのリンクと同じ見せ方で、乗せても見た目は変えない。
 * 太さと余白は、置く場所が足す。
 * アイコンを持つリンクや、属性の値、一覧の行、タブ、ボタンには使わない(docs/ui/principles.md の「1行のテキストのリンク」)。
 */
export const TEXT_LINK_CLASS_NAME =
  "rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
