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
  /** 項目を追加する。並び順は末尾の値を振る。末尾は、削除の印を付けた行も含めて数える。 */
  add(item: NewWorkItem): void;

  /** 削除の印のない項目を、並び順の順に返す。並び順が同じなら ID の順にする。 */
  list(): WorkItemSummary[];

  /** 削除の印のない1件の全体を返す。なければ `undefined` を返す。 */
  findById(id: string): WorkItem | undefined;

  /** 削除の印のない項目の、タイトル、種別、説明、更新日時を書き換える。並び順、状態、登録日時には触れない。 */
  update(id: string, values: WorkItemUpdate): void;

  /** 削除の印のない項目に、印を付ける。付けたら true、項目がないか印が付いていれば false を返す。 */
  markDeleted(id: string, deletedAt: Date): boolean;

  /** 削除の印を外す。項目があれば true を返す。印のない項目も true にする。 */
  restore(id: string): boolean;

  /** 削除の時刻(UTC のミリ秒)が `thresholdMs` 以前の行を、完全に消す。消した数を返す。 */
  purgeDeletedBefore(thresholdMs: number): number;
}
