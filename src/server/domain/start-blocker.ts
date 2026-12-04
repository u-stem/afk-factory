import type { WorkItemStatus } from "@/server/domain/work-item";

/** 待機中の項目に着手できない理由。 */
export type StartBlocker =
  "no_product" | "no_repository" | "repository_not_chosen" | "missing_config";

/**
 * 待機中の作業項目に、着手できない理由を答える。
 *
 * 確かめる順は、状態、プロダクト、プロダクトのリポジトリの数、使うリポジトリ、設定のファイル。
 *
 * @param input 項目の状態と、着手の判定に使う値。
 * @returns 着手できない理由。待機中でないか、着手できれば null。
 */
export function startBlocker(input: {
  readonly status: WorkItemStatus;
  /** 効いているプロダクトのリポジトリの表記。プロダクトがなければ undefined。 */
  readonly productRepositories: readonly string[] | undefined;
  /** 実際に使うリポジトリ。未定なら null。 */
  readonly repository: string | null;
  /** 着手の確かめが、設定のファイルがない印を付けたか。 */
  readonly missingConfig: boolean;
}): StartBlocker | null {
  if (input.status !== "todo") return null;
  if (input.productRepositories === undefined) return "no_product";
  if (input.productRepositories.length === 0) return "no_repository";
  if (input.repository === null) return "repository_not_chosen";
  return input.missingConfig ? "missing_config" : null;
}
