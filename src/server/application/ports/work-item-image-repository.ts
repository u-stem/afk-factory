import type {
  StoredWorkItemImage,
  WorkItemImageFailure,
  WorkItemImageSummary,
} from "@/server/domain/work-item-image";

/**
 * タスクの画像を、読むか1枚を消す保存先。
 *
 * 書くのは、タスクを足す処理だけである(`WorkItemRepository.add`、`AuditProposalLinkStore.addLinkedWorkItem`、`IssueIntakeStore.addItem`)。
 * タスクを完全に消すときは、`WorkItemRepository.purgeDeletedBefore` が一緒に消す。
 * タスクが生きているかは見ない。呼ぶ側が確かめる。
 */
export interface WorkItemImageRepository {
  /** タスクの画像を、並び順に返す。中身は読まない。 */
  list(workItemId: string): readonly WorkItemImageSummary[];

  /** タスクが取り込めなかった画像の、理由ごとの枚数を返す。 */
  listFailures(workItemId: string): readonly WorkItemImageFailure[];

  /** タスクの画像の中身と出どころを返す。そのタスクの画像でなければ undefined。 */
  find(workItemId: string, imageId: string): StoredWorkItemImage | undefined;

  /** タスクの画像を1枚消す。消したら true。そのタスクの画像でなければ false。タスクの更新日時は変えない。 */
  remove(workItemId: string, imageId: string): boolean;
}
