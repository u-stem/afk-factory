/**
 * 変更の危険度を撮る見本。偽の claude が、題で見分けて、いつもの1行のファイルのほかに足すファイル。
 *
 * どれも store-web の項目で、PR まで進む。危険度は、サーバーが、足したファイルから決める。
 * - `high`: DB の migration と、依存の宣言を足す。理由が2つ出て、高になる。確認待ちのまま残る
 * - `closed`: `high` と同じファイルを足す。流し方(`flow.ts`)が、PR を閉じて中止にする。統計の高の行に数えられる
 * - `medium`: 型検査の設定を足す。理由が1つ出て、中になる。流し方が、マージして完了にする
 * 上のほかの項目は、ファイルを足さない。低になり、理由は出ない。
 */

/** 偽の claude が足す1つのファイル。 */
export type RiskFile = {
  /** リポジトリの直下からのパス。 */
  readonly path: string;
  readonly text: string;
};

/** 危険度の見本の項目の題。 */
export const RISK_TITLES = {
  high: "商品の一覧に、在庫の数を出す",
  medium: "カートの合計が、送料を足す前の額になる",
  closed: "商品の画像の読み込みを遅らせて、最初の表示を軽くする",
} as const;

const HIGH_FILES: readonly RiskFile[] = [
  {
    path: "db/migrations/0002_add_stock_count.sql",
    text: "ALTER TABLE products ADD COLUMN stock_count integer;\n",
  },
  {
    path: "package.json",
    text: '{ "name": "store-web", "dependencies": { "zod": "^4.0.0" } }\n',
  },
];

const FILES: Readonly<Record<string, readonly RiskFile[]>> = {
  [RISK_TITLES.high]: HIGH_FILES,
  [RISK_TITLES.closed]: HIGH_FILES,
  [RISK_TITLES.medium]: [
    {
      path: "tsconfig.json",
      text: '{ "compilerOptions": { "strict": true } }\n',
    },
  ],
};

/**
 * 題の項目の変更に足すファイル。
 *
 * @param title 項目の題。分からなければ null。
 * @returns 足すファイル。危険度の見本の題でなければ空。
 */
export function riskFilesFor(title: string | null): readonly RiskFile[] {
  return title === null ? [] : (FILES[title] ?? []);
}
