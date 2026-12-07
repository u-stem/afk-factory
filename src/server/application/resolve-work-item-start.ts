import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  type ItemPreparation,
  itemPreparation,
  type PreparationView,
} from "@/server/domain/repository-preparation";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 作業項目が実際に使うリポジトリと、着手できない理由と、設定のファイルの形が合わない場所と、リポジトリの準備の状況を決める。
 *
 * 一覧と詳細で、同じ決め方にするために1か所に置く。
 *
 * @param item 作業項目。
 * @param productRepositories 効いているプロダクトのリポジトリの正式な表記。プロダクトがないか、消されていれば undefined。
 * @param blocks 着手の確かめが付けた印の置き場。
 * @param viewOf 効いているプロダクトのリポジトリの正式な表記から、リポジトリの準備の表示の値を引く関数。設定のファイルがない印のときだけ呼ぶ。
 * @returns 実際に使うリポジトリ(決まらなければ null)と、着手できない理由(待機中でないか、着手できれば null)と、
 *   設定のファイルの形が合わない場所と、上限を超えて持たなかった件数(着手できない理由が `invalid_config` のときだけで、ほかは null)と、
 *   リポジトリの準備の状況(着手できない理由が `missing_config` のときだけで、ほかは null)。
 */
export function resolveWorkItemStart(
  item: Pick<WorkItem, "id" | "status" | "repository">,
  productRepositories: readonly string[] | undefined,
  blocks: Pick<StartBlocks, "get">,
  viewOf: (repository: string) => PreparationView | null,
): {
  readonly effectiveRepository: string | null;
  readonly startBlocker: StartBlocker | null;
  readonly configIssues: RepoConfigIssues | null;
  readonly preparation: ItemPreparation | null;
} {
  const repository = effectiveRepository(item.repository, productRepositories);
  const block = blocks.get(item.id);
  // リポジトリの準備の値は、設定のファイルがない印のときだけ引く。ほかの項目で、リポジトリの準備の保存先を読まないため。
  const view =
    block?.reason === "missing_config" && repository !== null
      ? viewOf(repository)
      : null;
  const blocker = startBlocker({
    status: item.status,
    productRepositories,
    repository,
    block: block?.reason ?? null,
    awaitingApproval: view?.kind === "awaiting_approval",
  });
  return {
    effectiveRepository: repository,
    startBlocker: blocker,
    // 印が効いていないとき(一時停止の項目など)は、場所も出さない。
    configIssues:
      block?.reason === "invalid_config" && blocker === "invalid_config"
        ? block.issues
        : null,
    // 設定のファイルがないと言うときだけ、何が起きているかを添える。承認待ちは、理由 `config_awaiting_approval` が言う。
    preparation: blocker === "missing_config" ? itemPreparation(view) : null,
  };
}
