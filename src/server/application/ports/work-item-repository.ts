import type {
  NewWorkItem,
  WorkItem,
  WorkItemSummary,
} from "@/server/domain/work-item";

/**
 * 作業項目の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface WorkItemRepository {
  /** 項目と受け入れ条件を、1つのトランザクションで追加する。並び順は末尾の値を振る。 */
  add(item: NewWorkItem): void;

  /** 並び順の順に返す。並び順が同じなら ID の順にする。 */
  list(): WorkItemSummary[];

  /** 1件の全体を返す。受け入れ条件は順番の通りに並べる。なければ `undefined` を返す。 */
  findById(id: string): WorkItem | undefined;
}
