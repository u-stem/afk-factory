import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ExtensionIssues } from "@/server/domain/extension-issue";
import { waitsForStartAfter } from "@/server/domain/start-after";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 作業項目が実際に使うリポジトリと、着手できない理由と、設定のファイルの形が合わない場所と、拡張リポジトリの悪いファイルを決める。
 *
 * 一覧と詳細で、同じ決め方にするために1か所に置く。
 *
 * @param item 作業項目。
 * @param productRepositories 効いているプロダクトのリポジトリの正式な表記。プロダクトがないか、消されていれば undefined。
 * @param blocks 着手の確かめが付けた印の置き場。出す理由は、調査の上限の印を先にした `reasonOf` で決める。設定のファイルと拡張リポジトリの悪い場所は、確かめの印(`get`)から読む。
 * @param now 今の時刻。開始日時が来たかを決めるのに使う。
 * @returns 実際に使うリポジトリ(決まらなければ null)と、始められない理由(着手待ちでないか、始められれば null)と、
 *   設定のファイルの形が合わない場所と、上限を超えて持たなかった件数(着手できない理由が `invalid_config` のときだけで、ほかは null)と、
 *   拡張リポジトリの悪いファイルと、上限を超えて持たなかった件数(着手できない理由が `extension_invalid` のときだけで、ほかは null)。
 */
export function resolveWorkItemStart(
  item: Pick<WorkItem, "id" | "status" | "repository" | "startAfter">,
  productRepositories: readonly string[] | undefined,
  blocks: Pick<StartBlocks, "get" | "reasonOf">,
  now: Date,
): {
  readonly effectiveRepository: string | null;
  readonly startBlocker: StartBlocker | null;
  readonly configIssues: RepoConfigIssues | null;
  readonly extensionIssues: ExtensionIssues | null;
} {
  const repository = effectiveRepository(item.repository, productRepositories);
  const block = blocks.get(item.id);
  const blocker = startBlocker({
    status: item.status,
    productRepositories,
    repository,
    waitsForStartAfter: waitsForStartAfter(item.startAfter, now),
    block: blocks.reasonOf(item.id) ?? null,
  });
  return {
    effectiveRepository: repository,
    startBlocker: blocker,
    // 印が効いていないとき(一時停止の項目など)は、場所も出さない。
    configIssues:
      block?.reason === "invalid_config" && blocker === "invalid_config"
        ? block.issues
        : null,
    extensionIssues:
      block?.reason === "extension_invalid" && blocker === "extension_invalid"
        ? block.issues
        : null,
  };
}
