import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { StartBlocks } from "@/server/application/start-blocks";
import { holdsCiFiles } from "@/server/domain/ci-exposure";

/**
 * push の直前の、CI の確かめの答え。
 *
 * `clear` は push してよいこと。`holdCiFiles` が真なら、CI のファイルの変更は止める。
 * `blocked` は、判断が要るか、確かめられなかったこと。作業項目に CI の印を付けてある。
 */
export type BeforePushOutcome =
  | { readonly kind: "clear"; readonly holdCiFiles: boolean }
  | { readonly kind: "blocked" };

/**
 * push の直前に CI を確かめる関数。
 *
 * `target` は、実行の作業項目、作業項目の効いているプロダクト(なければ null)、実行のリポジトリの名前。
 */
export type CheckBeforePush = (target: {
  readonly workItemId: string;
  readonly productId: string | null;
  readonly fullName: string;
}) => Promise<BeforePushOutcome>;

const BLOCKED: BeforePushOutcome = { kind: "blocked" };

/**
 * push の直前に、リポジトリの CI の状態を確かめ直すユースケースを作る。
 *
 * 着手の前と同じく確かめる(`checkCiExposure`。新しい結果は使い回す)。GitHub の ID は渡さず、名前で引く。
 * 判断が要るか、gh で確かめられないか、記録がなければ(プロダクトが消えた、リポジトリを外したなど)、作業項目に CI の印を付け、push させない。
 * 記録がないと、人が選んだ進め方を読めず、CI のファイルの変更を止めるかを決められないため。
 * 判断が要るとき以外の印は、リポジトリの行を指さない(`repositoryId` が null)。着手の確かめが、確かめ直して外す。
 * push してよければ、記録した最新の結果と受け入れから、CI のファイルの変更を止めるかを決める(`holdsCiFiles`)。
 *
 * @param deps CI の確かめ、CI の記録の保存先、着手できない印の置き場。
 * @returns 実行の作業項目、プロダクト、リポジトリを受け取り、答えを返す関数。
 */
export function createCheckBeforePush(deps: {
  readonly checkCiExposure: CheckCiExposure;
  readonly records: Pick<CiExposureRecords, "findByName">;
  readonly blocks: Pick<StartBlocks, "set">;
}): CheckBeforePush {
  return async ({ workItemId, productId, fullName }) => {
    const outcome = await deps.checkCiExposure({
      productId,
      fullName,
      githubId: null,
    });
    const record =
      outcome.kind !== "clear" || productId === null
        ? undefined
        : deps.records.findByName(productId, fullName);
    if (record === undefined) {
      deps.blocks.set(workItemId, {
        reason: "ci_exposure",
        repositoryId:
          outcome.kind === "needs_decision" ? outcome.repositoryId : null,
      });
      return BLOCKED;
    }
    return {
      kind: "clear",
      holdCiFiles: holdsCiFiles(record.check, record.acceptance),
    };
  };
}
