/**
 * 設定の入切の、見た目と、変える関数。「自動進行」「スリープの防止」「通知」の入切が、同じ形で受け渡す。
 *
 * アプリの枠が持ち、サイドバーの行か設定の画面のスイッチと、コマンドパレットの両方へ渡す。見た目の元を1つにするため。
 */
export type SwitchState = {
  /** 今の見た目の入切。押した値へ、結果を待たずに替わる。 */
  readonly checked: boolean;
  /** 入切を変える。保存と読み直しが終わると解決する。 */
  readonly setChecked: (next: boolean) => Promise<void>;
};
