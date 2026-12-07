import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { StartBlocks } from "@/server/application/start-blocks";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 作業項目が実際に使うリポジトリと、着手できない理由と、設定のファイルの形が合わない場所を決める。
 *
 * 一覧と詳細で、同じ決め方にするために1か所に置く。
 *
 * @param item 作業項目。
 * @param productRepositories 効いているプロダクトのリポジトリの正式な表記。プロダクトがないか、消されていれば undefined。
 * @param blocks 着手の確かめが付けた印の置き場。
 * @param awaiting 最新の試みが承認待ちのリポジトリの正式な表記。
 * @returns 実際に使うリポジトリ(決まらなければ null)と、着手できない理由(待機中でないか、着手できれば null)と、
 *   設定のファイルの形が合わない場所と、上限を超えて持たなかった件数(着手できない理由が `invalid_config` のときだけで、ほかは null)。
 */
export function resolveWorkItemStart(
  item: Pick<WorkItem, "id" | "status" | "repository">,
  productRepositories: readonly string[] | undefined,
  blocks: Pick<StartBlocks, "get">,
  awaiting: ReadonlySet<string>,
): {
  readonly effectiveRepository: string | null;
  readonly startBlocker: StartBlocker | null;
  readonly configIssues: RepoConfigIssues | null;
} {
  const repository = effectiveRepository(item.repository, productRepositories);
  const block = blocks.get(item.id);
  const blocker = startBlocker({
    status: item.status,
    productRepositories,
    repository,
    block: block?.reason ?? null,
    awaitingApproval: repository !== null && awaiting.has(repository),
  });
  return {
    effectiveRepository: repository,
    startBlocker: blocker,
    // 印が効いていないとき(一時停止の項目など)は、場所も出さない。
    configIssues:
      block?.reason === "invalid_config" && blocker === "invalid_config"
        ? block.issues
        : null,
  };
}
