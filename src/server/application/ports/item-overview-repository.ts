import type { ItemOverview } from "@/server/domain/item-overview";
import type { WorkItem } from "@/server/domain/work-item";

/** 要点の元になる、タスクの文。 */
export type DescribedItem = Pick<
  WorkItem,
  "id" | "kind" | "source" | "title" | "description"
>;

/** 要点がどの文のものかを決める値。 */
type DrawnText = Pick<DescribedItem, "id" | "title" | "description">;

/** タスクの説明の要点の保存先。タスクごとに、いちばん新しい1件だけを持つ。 */
export interface ItemOverviewRepository {
  /**
   * 要点を読む。
   *
   * @param item タスク。
   * @returns 今のタイトルと説明からまとめた要点。まだないか、まとめた後に文が変わったか、読み戻せなければ null。
   */
  find(item: DrawnText): ItemOverview | null;

  /** 終わっておらず、削除の印もなく、`find` で読める要点のないタスクを、並び順の順に返す。説明の長さと、要点を作る種別かは見ない。 */
  listUndrawn(): readonly DescribedItem[];

  /**
   * 要点を書く。前の要点があれば、置き換える。
   *
   * タスクがないか、タイトルか説明が `item` と違えば、何も書かない。まとめている間に、人が文を直すことがあるためである。
   *
   * @param item 要点の元にしたタスク。
   * @param overview 要点。
   * @param createdAt 書いた時刻。
   */
  record(item: DrawnText, overview: ItemOverview, createdAt: Date): void;
}
