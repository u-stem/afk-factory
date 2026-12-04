import type { StartBlocks } from "@/server/application/start-blocks";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 作業項目が実際に使うリポジトリと、着手できない理由を決める。
 *
 * 一覧と詳細で、同じ決め方にするために1か所に置く。
 *
 * @param item 作業項目。
 * @param productRepositories 効いているプロダクトのリポジトリの正式な表記。プロダクトがないか、消されていれば undefined。
 * @param blocks 着手の確かめが付けた印の置き場。
 * @returns 実際に使うリポジトリ(決まらなければ null)と、着手できない理由(待機中でないか、着手できれば null)。
 */
export function resolveWorkItemStart(
  item: Pick<WorkItem, "id" | "status" | "repository">,
  productRepositories: readonly string[] | undefined,
  blocks: Pick<StartBlocks, "get">,
): {
  readonly effectiveRepository: string | null;
  readonly startBlocker: StartBlocker | null;
} {
  const repository = effectiveRepository(item.repository, productRepositories);
  return {
    effectiveRepository: repository,
    startBlocker: startBlocker({
      status: item.status,
      productRepositories,
      repository,
      missingConfig: blocks.get(item.id)?.reason === "missing_config",
    }),
  };
}
