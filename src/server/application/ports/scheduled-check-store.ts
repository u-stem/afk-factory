import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";

/** 書き込む、1つの定期の確認の流し方。`id` は、まだ決めていない登録のときだけ使う。 */
export type ScheduledCheckWrite = ScheduledCheckSetting & {
  readonly productId: string;
  /** 次に流す時刻。流さないなら null。 */
  readonly nextDueAt: Date | null;
};

/**
 * 人が決めた、定期の確認の流し方の保存先。
 *
 * 書き込みは、書くのと同じトランザクションで、設定の履歴に足す。値が変わらなかった書き込みは、足さない。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 * リポジトリを外すときと、プロダクトを消すときの片付けは、`ProductRepository` が行う。
 */
export interface ScheduledCheckStore {
  /** 生きているプロダクトの流し方を、決めた順に返す。 */
  list(productId: string): readonly ScheduledCheckSetting[];

  /**
   * 流し方を書く。同じリポジトリの同じ名前の行があれば、その行を書き換え、`id` は変えない。
   *
   * リポジトリが、生きているプロダクトの行でなければ、書かずに `repository_not_found` を返す。
   * 流す設定(`enabled`)で、生きているほかのプロダクトが、同じリポジトリの同じ名前を流していれば、書かずに `scheduled_elsewhere` を返す。
   */
  save(
    write: ScheduledCheckWrite,
  ): "saved" | "repository_not_found" | "scheduled_elsewhere";

  /** 生きているプロダクトの流し方を消す。消したら true、なければ false を返す。 */
  remove(productId: string, checkId: string): boolean;
}
