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
