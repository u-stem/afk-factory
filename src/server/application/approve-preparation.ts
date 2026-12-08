import type { Clock } from "@/server/application/ports/clock";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PreparationActionResult } from "@/server/application/preparation-action";
import {
  type ApprovedConfig,
  sameApprovedConfig,
} from "@/server/domain/config-draft";
import {
  canApprove,
  type ShownPreparation,
} from "@/server/domain/repository-preparation";

/**
 * 承認の結果。操作の結果に、案が持たない `CLAUDE.md` を足すと言われたこと(`no_claude_md`)を足したもの。
 *
 * `no_claude_md` は、見せていない `CLAUDE.md` を足させないために断る。
 */
export type ApprovePreparationResult =
  | PreparationActionResult
  | { readonly ok: false; readonly reason: "no_claude_md" };

export type ApprovePreparation = (
  productId: string,
  repositoryId: string,
  shown: ShownPreparation,
  config: ApprovedConfig,
  claudeMd: boolean,
) => ApprovePreparationResult;

/**
 * 人が、設定の案(直したものを含む)を承認するユースケースを作る。
 *
 * 画面が見せた最新の試みが承認待ちで、試みと版が今のものと同じときだけ受ける。違えば受けない(`stale`)。
 * 案が `CLAUDE.md` を持たないのに、足すと言われたときも受けない(`no_claude_md`)。見せていないものを足させないため。
 * 確かめの順番待ちにし、承認した設定と、`CLAUDE.md` を足すかを書く。前の知らせは消す。
 * 前の知らせが `publish_failed` で、コミットを作ってあり、送られた設定と `CLAUDE.md` を足すかが前に承認したものと同じなら、コミット、ブランチ、確かめの結果を残す。
 * 確かめは、`commitSha` があれば PR を作り直す確かめとして始まる。コマンドを流し直さないので、PR の本文は残した確かめの結果から作る。
 * それ以外は、前のコミット、ブランチ、確かめの結果を捨てる。
 *
 * @param deps プロダクトの保存先、リポジトリの準備の保存先、時刻、着手を確かめさせる関数。
 * @returns プロダクト、リポジトリの行の ID、画面が見せた試み、承認する設定、案の `CLAUDE.md` を足すかを受け取り、結果を返す関数。
 */
export function createApprovePreparation(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly preparations: Pick<PreparationRecords, "latest" | "update">;
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApprovePreparation {
  return (productId, repositoryId, shown, config, claudeMd) => {
    const repository = deps.products
      .findById(productId)
      ?.repositories.find((row) => row.id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    const latest = deps.preparations.latest(repository);
    if (latest === undefined || !canApprove(latest, shown)) {
      return { ok: false, reason: "stale" };
    }
    if (claudeMd && (latest.draft?.claudeMd ?? null) === null) {
      return { ok: false, reason: "no_claude_md" };
    }
    const retriesPublish =
      latest.notice?.kind === "publish_failed" &&
      latest.commitSha !== null &&
      latest.approval !== null &&
      sameApprovedConfig(latest.approval, config) &&
      latest.approvalClaudeMd === claudeMd;
    const updated = deps.preparations.update(latest.id, "awaiting_approval", {
      state: "verify_queued",
      approval: config,
      approvalClaudeMd: claudeMd,
      notice: null,
      ...(retriesPublish
        ? {}
        : {
            verification: null,
            verifiedSha: null,
            commitSha: null,
            branch: null,
          }),
      updatedAt: deps.clock.now(),
    });
    if (!updated) return { ok: false, reason: "stale" };
    deps.onMayStart();
    return { ok: true };
  };
}
