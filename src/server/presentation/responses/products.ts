import type { ProductDetail } from "@/server/application/get-product";
import type { ProductScheduledCheck } from "@/server/application/list-all-scheduled-checks";
import type { ListedScheduledCheck } from "@/server/application/list-scheduled-checks";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { CachedCandidates } from "@/server/application/ports/repository-candidate-cache";
import { ISSUE_LABEL_SUFFIX } from "@/server/domain/issue-label";

export function toProductSummaryResponse(product: ProductListItem) {
  return {
    id: product.id,
    name: product.name,
    repositories: product.repositories,
  };
}

/**
 * 覚えたリポジトリの候補の一覧を、応答の形にする。
 *
 * @param list 覚えた一覧。
 * @returns 候補と、読んだ時刻(`fetchedAt`、ISO の文字列)。
 */
export function toCandidateListResponse(list: CachedCandidates) {
  return {
    items: list.candidates.map((candidate) => ({
      githubId: candidate.githubId,
      fullName: candidate.fullName,
      isPrivate: candidate.isPrivate,
    })),
    fetchedAt: list.fetchedAt.toISOString(),
  };
}

/**
 * 定期の確認の1行を、応答の形にする。
 *
 * @param check 定期の確認の1行。
 * @returns 登録(`registration`)と、人が決めた流し方(`setting`)と、流した様子(`progress`)と、最近の結果(`results`、新しい順)。流し方に、リポジトリと名前は重ねない。
 */
export function toScheduledCheckResponse(check: ListedScheduledCheck) {
  const { setting, progress } = check;
  return {
    repository: check.repository,
    name: check.name,
    state: check.state,
    registration:
      check.registration === null
        ? null
        : { run: check.registration.run, prompt: check.registration.prompt },
    setting:
      setting === null
        ? null
        : {
            id: setting.id,
            enabled: setting.enabled,
            approvedCommand: setting.approvedCommand,
            schedule: setting.schedule,
            passGhLogin: setting.passGhLogin,
          },
    progress:
      progress === null
        ? null
        : {
            nextDueAt: progress.nextDueAt?.toISOString() ?? null,
            activity: progress.activity,
            last:
              progress.last === null
                ? null
                : {
                    finishedAt: progress.last.finishedAt.toISOString(),
                    outcome: progress.last.outcome,
                    reason: progress.last.reason,
                  },
            block: progress.block,
          },
    results: check.results.map((result) => ({
      id: result.id,
      finishedAt: result.finishedAt.toISOString(),
      outcome: result.outcome,
      reason: result.reason,
      workItem:
        result.workItem === null
          ? null
          : { id: result.workItem.id, number: result.workItem.number },
    })),
  };
}

/**
 * すべてのプロダクトの一覧の、定期の確認の1行を、応答の形にする。
 *
 * @param check 定期の確認の1行と、そのプロダクト。
 * @returns 1つのプロダクトの一覧と同じ形に、プロダクト(`product`)を添えたもの。
 */
export function toProductScheduledCheckResponse(check: ProductScheduledCheck) {
  return {
    product: { id: check.product.id, name: check.product.name },
    ...toScheduledCheckResponse(check),
  };
}

/**
 * プロダクトの詳細を、応答の形にする。
 *
 * @param product プロダクトの詳細。
 * @returns リポジトリ、拡張リポジトリ、Issue のラベル、実行の上限、作業項目の数を含む応答の形。
 */
export function toProductResponse(product: ProductDetail) {
  return {
    id: product.id,
    name: product.name,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    repositories: product.repositories.map((repository) => ({
      id: repository.id,
      fullName: repository.fullName,
      githubId: repository.githubId,
      configMissing: repository.configMissing,
      setupInProgress: repository.setupInProgress,
      blocker:
        repository.blocker?.kind === "access"
          ? {
              ...repository.blocker,
              checkedAt: repository.blocker.checkedAt.toISOString(),
            }
          : repository.blocker,
    })),
    extension:
      product.extension === null
        ? null
        : {
            fullName: product.extension.fullName,
            githubId: product.extension.githubId,
            blocker: product.extension.blocker,
          },
    issueLabel: {
      prefix: product.issueLabel.prefix,
      name: product.issueLabel.name,
      factoryPrefix: product.issueLabel.factoryPrefix,
      // 固定の末尾。画面が、接頭辞の欄に添えるために読む。
      suffix: ISSUE_LABEL_SUFFIX,
      shared: product.issueLabel.shared.map((other) => ({
        id: other.id,
        name: other.name,
        repositories: other.repositories,
      })),
    },
    // null の項目は、全体の設定に従う。画面は、`factory` の値を添えて出す。
    runLimits: {
      timeLimitMinutes: product.runLimits.product.timeLimitMinutes,
      budgetUsd: product.runLimits.product.budgetUsd,
      factory: {
        timeLimitMinutes: product.runLimits.factory.timeLimitMinutes,
        budgetUsd: product.runLimits.factory.budgetUsd,
      },
    },
    workItemCount: product.workItemCount,
  };
}
