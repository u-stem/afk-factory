/**
 * ファクトリーが作る PR の本文の、節と欄の名前。
 *
 * 同梱のテンプレート(`pr-template.md`)の見出しと、同じ文字にする。テンプレートは Markdown なので、ここから作れず、検査が照らす(`pr-template.medium.test.ts`)。
 * 本文を読むコード(`openPointCount`、`verifiedCommands`)と、本文を頼む文が、この名前で欄を指す。
 *
 * - `yourTurn`: マージする人がすること。マージの前に決める点が並ぶ
 * - `afterMerge`: `yourTurn` の中の、マージの後にすること。この行より後ろは、決める点ではない
 * - `effects`: 動きが変わる、ほかの場所と、困ることがありうる場合
 * - `unchecked`: 動かして確かめていないこと
 * - `checked`: 実際に動かしたコマンドと操作。畳んだ欄である
 */
export const PR_SECTIONS = {
  yourTurn: "あなたがすること",
  afterMerge: "マージの後にすること",
  effects: "起こりうること",
  unchecked: "未確認",
  checked: "確認したこと",
} as const;
