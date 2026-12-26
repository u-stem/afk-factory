import type {
  StoredWorkItemImage,
  WorkItemImageFailure,
  WorkItemImageSummary,
} from "@/server/domain/work-item-image";

/**
 * 作業項目の画像を、読むか1枚を消す保存先。
 *
 * 書くのは、項目を足す処理だけである(`WorkItemRepository.add`、`AuditProposalLinkStore.addLinkedWorkItem`、`IssueIntakeStore.addItem`)。
 * 項目を完全に消すときは、`WorkItemRepository.purgeDeletedBefore` が一緒に消す。
 * 項目が生きているかは見ない。呼ぶ側が確かめる。
 */
export interface WorkItemImageRepository {
  /** 項目の画像を、並び順に返す。中身は読まない。 */
  list(workItemId: string): readonly WorkItemImageSummary[];

  /** 項目が取り込めなかった画像の、理由ごとの枚数を返す。 */
  listFailures(workItemId: string): readonly WorkItemImageFailure[];

  /** 項目の画像の中身と出どころを返す。その項目の画像でなければ undefined。 */
  find(workItemId: string, imageId: string): StoredWorkItemImage | undefined;

  /** 項目の画像を1枚消す。消したら true。その項目の画像でなければ false。項目の更新日時は変えない。 */
  remove(workItemId: string, imageId: string): boolean;
}
