import type { RepositoryDenial } from "@/server/domain/repository-access";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 着手の確かめが付ける印の理由。設定のファイルがないか壊れていること、リポジトリを使ってはいけない理由、CI の判断が要ること。
 *
 * `config_present` と `setup_in_progress` は初期設定の項目だけが持つ。
 * `config_present` は、設定のファイルが、もうあること。
 * `setup_in_progress` は、同じリポジトリの別の初期設定の項目が、もう進んでいること。
 */
export type StartBlockReason =
  | "missing_config"
  | "invalid_config"
  | "config_present"
  | "setup_in_progress"
  | RepositoryDenial
  | "ci_exposure";

/** 待機中の項目に着手できない理由と、一時停止の項目を再開できない理由。`config_awaiting_approval` は、設定のファイルがなく、その案が承認を待っていること。 */
export type StartBlocker =
  | "no_product"
  | "no_repository"
  | "repository_not_chosen"
  | StartBlockReason
  | "config_awaiting_approval";

/**
 * 作業項目に、着手できない理由を答える。
 *
 * 待機中の項目は、状態、プロダクト、プロダクトのリポジトリの数、使うリポジトリ、設定の案の承認待ち、着手の確かめの印の順に確かめる。
 * 設定の案の承認待ちは、設定のファイルがない印のときだけ、その印の代わりに答える。
 * 一時停止の項目には、再開の前の確かめが付けた、リポジトリを使ってはいけない印と、CI の判断が要る印だけを答える。設定の案の承認待ちは答えない。
 *
 * @param input 項目の状態と、着手の判定に使う値。
 * @returns 着手できない理由。待機中でも一時停止でもないか、着手できれば null。
 */
export function startBlocker(input: {
  readonly status: WorkItemStatus;
  /** 効いているプロダクトのリポジトリの表記。プロダクトがなければ undefined。 */
  readonly productRepositories: readonly string[] | undefined;
  /** 実際に使うリポジトリ。未定なら null。 */
  readonly repository: string | null;
  /** 着手の確かめが付けた印の理由。印がなければ null。 */
  readonly block: StartBlockReason | null;
  /** 使うリポジトリの準備の、最新の試みが承認待ちか。 */
  readonly awaitingApproval: boolean;
}): StartBlocker | null {
  if (input.status === "paused") {
    return input.block === "missing_config" ||
      input.block === "invalid_config" ||
      input.block === "config_present" ||
      input.block === "setup_in_progress"
      ? null
      : input.block;
  }
  if (input.status !== "todo") return null;
  if (input.productRepositories === undefined) return "no_product";
  if (input.productRepositories.length === 0) return "no_repository";
  if (input.repository === null) return "repository_not_chosen";
  // 案が承認を待つ間は、人がすることを、案を確かめることにする。印は、着手の確かめが付けたまま(`missing_config`)。
  if (input.block === "missing_config" && input.awaitingApproval) {
    return "config_awaiting_approval";
  }
  return input.block;
}
