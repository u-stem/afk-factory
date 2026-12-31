import type { Overview } from "@/server/domain/overview";
import type { WorkItem } from "@/server/domain/work-item";

/** 図解の元になる、タスクの文。 */
export type DescribedItem = Pick<
  WorkItem,
  "id" | "kind" | "source" | "title" | "description"
>;

/** 図解がどの文のものかを決める値。 */
type DrawnText = Pick<DescribedItem, "id" | "title" | "description">;

/** タスクの説明の図解の保存先。タスクごとに、いちばん新しい1件だけを持つ。 */
export interface ItemOverviewRepository {
  /**
   * 図解を読む。
   *
   * @param item タスク。
   * @returns 今のタイトルと説明から描いた図解。まだないか、描いた後に文が変わったか、読み戻せなければ null。
   */
  find(item: DrawnText): Overview | null;

  /** 終わっておらず、削除の印もなく、`find` で読める図解のないタスクを、並び順の順に返す。説明の長さと、図解を作る種別かは見ない。 */
  listUndrawn(): readonly DescribedItem[];

  /**
   * 図解を書く。前の図解があれば、置き換える。
   *
   * タスクがないか、タイトルか説明が `item` と違えば、何も書かない。描いている間に、人が文を直すことがあるためである。
   *
   * @param item 図解の元にしたタスク。
   * @param overview 図解。
   * @param createdAt 書いた時刻。
   */
  record(item: DrawnText, overview: Overview, createdAt: Date): void;
}
