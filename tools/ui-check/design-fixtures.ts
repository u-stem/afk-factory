/**
 * 設計の見本。偽の claude が返す設計。
 *
 * 見本の項目(`STORE_WORK_ITEMS.designFirst`)は、設計から始めるパターンの実装の項目で、実装の前に、設計を書かされる。
 * 設計は、要約、方針(Markdown とコードの囲み)、変える見込みのファイル、決まっていない点を持つ。
 * 中身は、画面で設計をどう出すかを撮るための見本で、実際の設計に近い、信じられる日本語にしてある。
 */

/** 見本の項目の題。偽の claude は、設計の頼みの区切りから、この題を読む。 */
export const DESIGN_FIRST_TITLE = "注文の履歴を、CSV で書き出せるようにする";

/**
 * 設計の確認を待つ見本の項目(`STORE_WORK_ITEMS.designGate`)の題。
 * この項目の設計は、人が承認しないまま、見本の流れの最後まで、設計の確認の節に出る。
 */
export const DESIGN_GATE_TITLE =
  "注文の件数を、期間ごとに数えて見られるようにする";

// 形は src/server/infrastructure/design-format.ts の入力と同じ。
const DESIGN_OUTPUT = {
  summary:
    "注文の履歴の画面に、期間を決めて CSV を書き出すボタンを足す。書き出しはサーバーで行い、画面は、できたファイルを受け取る。",
  approach: [
    "書き出しは、サーバーの新しい入口と、その結果を受け取る画面の部品に分ける。",
    "",
    "- 入口: `GET /api/orders/export` が、期間を受け取り、行ごとに書き出して返す",
    "- 画面: 履歴の見出しの右に「CSV で書き出す」を置き、押すと入口を呼んで、ファイルを保存させる",
    "- 列は、注文の番号、日時、合計、状態の4つにする",
    "",
    "金額と日時の書き方は、既にある `formatMoney()` と `formatDate()` を使い、新しい書式は作らない。",
    "",
    "```ts",
    "// 1件を1行にする。コンマと改行を含む値は、引用符で囲む。",
    "const row = [order.number, formatDate(order.at), formatMoney(order.total), order.state];",
    "```",
    "",
    "テストは、行の書き方(引用符、空の期間)を、純粋な関数として確かめる。入口は、1件の期間で確かめる。",
  ].join("\n"),
  files: [
    "src/orders/export-csv.ts",
    "src/orders/export-csv.test.ts",
    "src/routes/orders-export.ts",
    "src/pages/order-history.tsx",
  ],
  openQuestions: [
    "書き出す期間の上限は、30 日と 1 年のどちらにするか(30 日を勧める)。",
  ],
} as const;

/**
 * 偽の claude が、設計を頼まれたときの答え。
 *
 * @returns 要約、方針、変えるファイル4件、決まっていない点1件の設計。
 */
export function designOutput() {
  return DESIGN_OUTPUT;
}
