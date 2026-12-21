import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { WorkItemFlow } from "@/server/domain/work-item";

/**
 * 分ける案の子の1件。設計が、作業項目を子に分けるときの、子の作業項目になるもの。
 */
export type DesignChild = {
  /** 子の題。1行。 */
  readonly title: string;
  /** 子の説明。Markdown を使ってよい。 */
  readonly description: string;
  /** 子が受け持つ、人が承認した要件の受け入れ条件の番号。1から数える。1件以上ある。 */
  readonly criteria: readonly number[];
  /** 子の順番。子の並びの中で、1から n まで1つずつ持つ。 */
  readonly order: number;
  /**
   * 子が頼る、前の子の順番(`order`)。自分より前の子だけを指せる。
   *
   * 同じ子を2回書いても、断らない。頼る先の集まりの意味は変わらないため。
   */
  readonly dependsOn: readonly number[];
};

/**
 * 設計の分ける案。子の並びと、分けないときの理由を持つ。
 *
 * 子が空なら、分けない案である。
 */
export type DesignSplit = {
  readonly children: readonly DesignChild[];
  /**
   * 分けない理由。1行。分けるときは空でもよい。
   *
   * 子があるときに理由が書いてあっても、断らない。子の受け持ちと順番は、理由で変わらないため。
   * 理由も指紋に入るので、人は、子と理由の両方を見て承認する。
   */
  readonly noSplitReason: string;
};

/**
 * 分ける案を確かめる文脈。
 */
export type SplitContext = {
  /** 人が承認した要件の、受け入れ条件の件数。パターンが要件を書かなければ undefined。 */
  readonly criteriaCount: number | undefined;
  /** 項目を子に分けてよいか(`isSplittable`)。 */
  readonly splittable: boolean;
};

/**
 * 分ける案を受け取らない理由の一覧。
 *
 * - `not_splittable`: 分けられない項目か段なのに、子がある
 * - `blank_child`: 題か説明が空か、受け持つ受け入れ条件のない子がある
 * - `out_of_range`: 受け入れ条件の範囲の外の番号を持つ子がある
 * - `overlap`: 同じ受け入れ条件を、2回以上受け持つ(2つ以上の子か、1つの子の中で)
 * - `gap`: どの子も受け持たない受け入れ条件がある
 * - `order`: 子の順番が、1から n までの並びになっていない
 * - `forward_dependency`: 自分か、自分より後ろの順番に頼る子がある
 */
const SPLIT_PROBLEMS = [
  "not_splittable",
  "blank_child",
  "out_of_range",
  "overlap",
  "gap",
  "order",
  "forward_dependency",
] as const;

/** 分ける案を受け取らない理由。 */
export type SplitProblem = (typeof SPLIT_PROBLEMS)[number];

/**
 * 項目を、設計の分ける案で子に分けてよいかを答える。
 *
 * 要件を書いた後に設計を書くパターン(`requirements_design_first`)で、実装の流れの項目だけが分けられる。
 * 子が受け持つ受け入れ条件は、人が承認した要件のものなので、要件のないパターンでは分けない。
 * 調査、レビュー、初期設定の流れは、結果の文か設定のファイルを書くだけで、分ける実装がない。
 *
 * 種別の一覧でなく流れで分けるのは、新しい流れの種別が、分けてよい側へ黙って入らないためである。
 * 種別でなく流れを受け取るのは、`work-item.ts` を読み込むと、`design.ts` との間で読み込みが輪になるためである。
 *
 * @param pattern 実行の流れのパターン。
 * @param flow 項目の種別の流れ(`flowOf`)。
 */
export function isSplittable(
  pattern: FlowPattern,
  flow: WorkItemFlow,
): boolean {
  return pattern === "requirements_design_first" && flow === "implementation";
}

// 1から `count` までの整数か。
const inRange = (value: number, count: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= count;

/**
 * 分ける案の、子どうしの組み立てを確かめる。長さと件数の上限は見ない(`readDesign` が見る)。
 *
 * 子が空の案は、分けない案なので、確かめることがない。
 * 理由が複数あるときは、上の一覧(`SPLIT_PROBLEMS`)の順で、最初のものを返す。
 * 頼る先が前の子だけなので、頼り方が輪になる案は、`forward_dependency` になる。
 *
 * @param split 1行にそろえた分ける案。
 * @param context 分けてよいかと、受け入れ条件の件数。
 * @returns 受け取らない理由。受け取れるなら undefined。
 */
export function checkSplit(
  split: DesignSplit,
  context: SplitContext,
): SplitProblem | undefined {
  const { children } = split;
  if (children.length === 0) return undefined;
  const count = context.criteriaCount;
  if (!context.splittable || count === undefined) return "not_splittable";
  if (
    children.some(
      (child) =>
        child.title === "" ||
        child.description === "" ||
        child.criteria.length === 0,
    )
  ) {
    return "blank_child";
  }
  const criteria = children.flatMap((child) => child.criteria);
  if (criteria.some((criterion) => !inRange(criterion, count))) {
    return "out_of_range";
  }
  if (new Set(criteria).size !== criteria.length) return "overlap";
  if (new Set(criteria).size !== count) return "gap";
  const orders = new Set(children.map((child) => child.order));
  if (
    orders.size !== children.length ||
    children.some((child) => !inRange(child.order, children.length))
  ) {
    return "order";
  }
  if (
    children.some((child) =>
      child.dependsOn.some(
        (before) =>
          !Number.isInteger(before) || before < 1 || before >= child.order,
      ),
    )
  ) {
    return "forward_dependency";
  }
  return undefined;
}
