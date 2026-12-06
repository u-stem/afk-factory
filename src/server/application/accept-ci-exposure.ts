import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  ciExposureState,
  type CiExposureView,
  ciExposureView,
  ciFindingsKey,
} from "@/server/domain/ci-exposure";

export type AcceptCiExposure = (
  productId: string,
  repositoryId: string,
  input: { readonly findingsKey: string },
) =>
  | { readonly ok: true; readonly value: CiExposureView }
  | { readonly ok: false; readonly reason: "not_found" | "stale" };

/**
 * 人が、リポジトリの CI の危険を受け入れるユースケースを作る。
 *
 * 受け入れるのは、画面が見せた、見つかったものの集まりだけにする。
 * `findingsKey` が、記録した結果の見つかったものの鍵(`ciFindingsKey`)と違えば、受け入れない(`stale`)。
 * 見ていない危険を受け入れさせないため。まだ調べていない結果も、同じく受け入れない。
 * 調べた時刻は比べない。着手できない項目は定期的に確かめ直されて、中身が同じでも時刻が替わるため。
 * 記録した結果の判断が要らなければ(安全か受け入れ済み)、何も足さずに、今の状態を返す。
 * 受け入れたら、見つかったものをすべて記録に足し、そのリポジトリの CI の印をすぐ外し、着手を確かめさせる(`onMayStart`)。
 * 読んでから足すまでは同期で走るので、その間に記録が替わることはない。
 *
 * @param deps 記録の保存先、着手できない印の置き場、時刻と ID の ports、着手を確かめさせる関数。
 * @returns プロダクト、リポジトリの行の ID、画面が見せた見つかったものの鍵を受け取り、新しい状態か理由を返す関数。
 *   プロダクトかリポジトリがなければ `not_found`、鍵が違うか調べていなければ `stale`。
 */
export function createAcceptCiExposure(deps: {
  readonly records: Pick<CiExposureRecords, "find" | "addAcceptance">;
  readonly blocks: Pick<StartBlocks, "clearCiExposure">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly onMayStart: () => void;
}): AcceptCiExposure {
  return (productId, repositoryId, input) => {
    const record = deps.records.find(productId, repositoryId);
    if (record === undefined) return { ok: false, reason: "not_found" };
    const { check, acceptance, repository } = record;
    if (check === null || ciFindingsKey(check.findings) !== input.findingsKey) {
      return { ok: false, reason: "stale" };
    }
    if (ciExposureState(check, acceptance) !== "needs_decision") {
      return { ok: true, value: ciExposureView(check, acceptance) };
    }
    const decided = { accepted: check.findings, decidedAt: deps.clock.now() };
    deps.records.addAcceptance({
      id: deps.ids.generate(),
      productId,
      githubId: repository.githubId,
      fullName: repository.fullName,
      choice: "accept",
      ...decided,
    });
    deps.blocks.clearCiExposure(repositoryId);
    deps.onMayStart();
    return { ok: true, value: ciExposureView(check, decided) };
  };
}
