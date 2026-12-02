import type {
  NewWorkItem,
  ValidWorkItemInput,
  WorkItem,
  WorkItemSummary,
} from "@/server/domain/work-item";

/** 書き換える値。タイトル、種別、説明と、その時刻。 */
export type WorkItemUpdate = ValidWorkItemInput & {
  readonly updatedAt: Date;
};

/**
 * 作業項目の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface WorkItemRepository {
  /** 項目を追加する。並び順は末尾の値を振る。 */
  add(item: NewWorkItem): void;

  /** 並び順の順に返す。並び順が同じなら ID の順にする。 */
  list(): WorkItemSummary[];

  /** 1件の全体を返す。なければ `undefined` を返す。 */
  findById(id: string): WorkItem | undefined;

  /** タイトル、種別、説明、更新日時を書き換える。並び順、状態、登録日時には触れない。 */
  update(id: string, values: WorkItemUpdate): void;
}
