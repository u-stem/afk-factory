import type {
  FinishedMockupRevision,
  MockupRevision,
} from "@/server/domain/mockup-revision";

/**
 * 画面のモックアップの直しの保存先。直しは、1回1行である。
 *
 * 頼まれた直しは、実行の一時停止と一緒に `WorkItemRepository.redoMockup` が足す。
 * 設計と、最初の見本の記録は書き換えない。直した見本は、`DesignMockupRepository.findByRun` と、設計の読み出しが返す。
 */
export interface MockupRevisionRepository {
  /**
   * 直しの結果を、1回だけ書く。
   *
   * 設計を承認してあるか、終えていない、その番号の直しがなければ、実行の ID を添えた例外を投げ、何も書かない。承認した見本を、後から替えないためである。
   *
   * @param revision 終えた直し。
   */
  finish(revision: FinishedMockupRevision): void;
  /**
   * 実行の直しを、番号の順に返す。
   *
   * 結果を読み戻せない行は、直せなかった記録(`unreadable_record`)にする。
   * 終えていない直しの金額と時間は、いままでに使った分である。設計の役割の合計から求めるので、設計の文を読み戻せなくても返す。
   *
   * @param runId 実行の ID。
   * @returns 直しの並び。なければ空。
   */
  listByRun(runId: string): readonly MockupRevision[];
  /**
   * タスクの実行の直しを、実行ごとに、番号の順に返す。
   *
   * @param workItemId タスクの ID。
   * @returns 実行の ID から引ける、直しの並び。直しのない実行は入らない。
   */
  listByWorkItem(
    workItemId: string,
  ): ReadonlyMap<string, readonly MockupRevision[]>;
}
