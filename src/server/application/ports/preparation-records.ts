import type { RepositoryOwner } from "@/server/domain/repository-identity";
import type {
  Preparation,
  PreparationState,
} from "@/server/domain/repository-preparation";

/** 試みの書き換えの内容。書いた列だけを変え、`updatedAt` は必ず書く。 */
export type PreparationChange = Partial<
  Pick<
    Preparation,
    | "state"
    | "version"
    | "draft"
    | "baseSha"
    | "sessionId"
    | "costUsd"
    | "activeMs"
    | "failureKind"
    | "failureDetail"
    | "approval"
    | "approvalClaudeMd"
    | "verifiedSha"
    | "commitSha"
    | "verification"
    | "notice"
    | "branch"
    | "prNumber"
    | "prUrl"
    | "finishedAt"
    | "githubId"
    | "fullName"
  >
> & { readonly updatedAt: Date };

/**
 * リポジトリの準備の試みの保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface PreparationRecords {
  /** すべての試みを、古い順(作った時刻、同じなら ID)に返す。 */
  list(): readonly Preparation[];

  /**
   * リポジトリの最新の試みを返す。新しさは、作った時刻、同じなら ID の大きい方で決める。
   *
   * どの試みが同じリポジトリのものかは、`isSameRepository` の決まりに従う。
   * 選ぶのは保存先で、JSON の列を確かめて読み戻すのは、返す1行だけである。
   * ID を持つリポジトリの試みは、ID の索引で最新の1行を引くので、その履歴の長さによらない。
   * ID を持たない行は、名前で絞るため、その行をすべて調べる。リポジトリが ID を持たないときは、名前で表全体を調べる。
   *
   * @returns 最新の試み。リポジトリの試みがなければ undefined。
   */
  latest(repository: RepositoryOwner): Preparation | undefined;

  /** 試みを1行足す。 */
  add(preparation: Preparation): void;

  /**
   * 状態が `from` のときだけ、試みを書き換える。
   *
   * @returns 書き換えたら true。行がないか、状態が `from` でなければ false。
   */
  update(
    id: string,
    from: PreparationState,
    change: PreparationChange,
  ): boolean;
}
