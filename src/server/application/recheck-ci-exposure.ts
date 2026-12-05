import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import {
  type CiExposureView,
  ciExposureView,
} from "@/server/domain/ci-exposure";
import type { GhFailure } from "@/server/domain/gh-failure";

export type RecheckCiExposure = (
  productId: string,
  repositoryId: string,
) => Promise<
  | { readonly ok: true; readonly value: CiExposureView }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "unavailable";
      readonly failure: GhFailure;
    }
>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;

/**
 * 画面の「確かめ直す」で、リポジトリの CI を、その場で調べ直すユースケースを作る。
 *
 * 記録した結果は使わずに、GitHub に問い合わせて記録する(`checkCiExposure`)。
 * 安全か受け入れ済みと分かったら、印を外した後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps 記録の保存先、CI の確かめ、着手を確かめさせる関数。
 * @returns プロダクトとリポジトリの行の ID を受け取り、新しい状態か理由を返す関数。
 *   プロダクトかリポジトリがなければ `not_found`、gh で問い合わせられなければ `unavailable`。
 */
export function createRecheckCiExposure(deps: {
  readonly records: Pick<CiExposureRecords, "find">;
  readonly checkCiExposure: CheckCiExposure;
  readonly onMayStart: () => void;
}): RecheckCiExposure {
  return async (productId, repositoryId) => {
    const record = deps.records.find(productId, repositoryId);
    if (record === undefined) return NOT_FOUND;
    const { fullName, githubId } = record.repository;
    const outcome = await deps.checkCiExposure(
      { productId, fullName, githubId },
      { reuse: false },
    );
    if (outcome.kind === "failed") {
      return { ok: false, reason: "unavailable", failure: outcome.failure };
    }
    if (outcome.kind === "clear") deps.onMayStart();
    const current = deps.records.find(productId, repositoryId);
    return current === undefined
      ? NOT_FOUND
      : { ok: true, value: ciExposureView(current.check, current.acceptance) };
  };
}
