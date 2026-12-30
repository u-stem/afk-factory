import type { NewWorkItem } from "@/server/domain/work-item";

/**
 * 点検の登録。流し方を消して決め直しても、リポジトリを外して同じプロダクトに登録し直しても、同じ登録である。
 * 外した後に、同じプロダクトに残した行が、同じリポジトリだと分かったときも、同じ登録である。
 */
type Registration = { readonly repositoryId: string; readonly name: string };

/** 見つけた問題と、足すタスク。 */
type FoundProblem = {
  /** 問題の行の ID。 */
  readonly id: string;
  /** 問題を見つけた回。 */
  readonly attemptId: string;
  /** その回が流したコマンドの全文。 */
  readonly command: string;
  /** 同じ問題かを比べる文(`comparableProblem`)。保存先は、ハッシュだけを残す。 */
  readonly comparable: string;
  readonly item: NewWorkItem;
};

/**
 * 点検が見つけた問題と、足したタスクの保存先。
 *
 * 終わっていないタスクは、完了でも中止でもなく、削除していないものである。失敗も含む。
 */
export interface ScheduledCheckProblemStore {
  /** 登録が前に足したタスクに、終わっていないものがあるか。 */
  hasOpenItem(registration: Registration): boolean;

  /**
   * タスクと、問題の記録を、1つのトランザクションで足す。足してよいかも、同じトランザクションで読み直す。
   *
   * @returns 足したら `item_added`。次のときは、何も書かない。
   *   - `skipped`: 流す間に、人が切にしたか、設定を消したか、別のコマンドを認めた
   *   - `previous_open`: 前に足したタスクが終わっていない
   *   - `same_as_declined`: 人が見送った問題と同じで、その後に点検が成功していない
   */
  add(
    problem: FoundProblem,
  ): "item_added" | "skipped" | "previous_open" | "same_as_declined";

  /** 点検が成功したので、登録の問題をすべて解けたものにする。同じ問題がまた出たら、足せるようになる。 */
  resolve(registration: Registration, at: Date): void;
}
