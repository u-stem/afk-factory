import type { ShareBar } from "@/client/features/stats/lib/share-bar";

/** 統計の表の列。 */
export type StatsTableColumn = {
  readonly id: string;
  readonly label: string;
  /**
   * 列の幅(rem)。名前と、いちばん長い値が、折り返さずに収まる幅にする。
   */
  readonly width: number;
};

/** 統計の表の値1つ。 */
export type StatsTableCell = {
  readonly id: string;
  readonly text: string;
  /** 控えめに出すか。行は記録を持つが、この値だけ記録がないとき(effort)に使う。 */
  readonly muted?: boolean;
  /** 列の幅より長いとき、「…」で切るか。長さが決まっていない値(effort)だけが持つ。 */
  readonly clip?: boolean;
};

/** 統計の表の行。 */
type StatsTableRow = {
  readonly id: string;
  readonly label: string;
  /** 記録のない行か(モデルの名前なし)。名前も数字も、控えめに出す。 */
  readonly unrecorded: boolean;
  /** 名前の下に引く内訳の棒。表の行が、同じ分母を分け合うときだけ持つ(モデルの費用)。 */
  readonly bar?: ShareBar;
  /** 列と同じ順の値。`id` は、その値の列の `id` である。 */
  readonly cells: readonly StatsTableCell[];
};

/** 統計の表1つ。モデルごとの呼び出しの表を、`StatsTableView` が描く。 */
export type StatsTable = {
  readonly id: string;
  readonly title: string;
  /** 行の名前の列の名前。画面には出さず、読み上げだけが読む。 */
  readonly rowHeader: string;
  readonly columns: readonly StatsTableColumn[];
  readonly rows: readonly StatsTableRow[];
};
