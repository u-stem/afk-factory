import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  checkPushNameRepository,
  runRepositoryTarget,
} from "@/server/application/run-repository-target";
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

/** push の直前に、実行のリポジトリの CI を確かめる関数。 */
export type CheckBeforePush = (
  run: Pick<Run, "workItemId" | "repository">,
) => Promise<BeforePushOutcome>;

const BLOCKED: BeforePushOutcome = { kind: "blocked" };

/**
 * push の直前に、リポジトリの CI の状態を確かめ直すユースケースを作る。
 *
 * プロダクトとリポジトリは、再開の前の確かめと同じく決める(`runRepositoryTarget`)。改名の後も、保存した行に当たるため。
 * 保存した行の GitHub の ID を添えて、着手の前と同じく確かめる(`checkCiExposure`。新しい結果は使い回す)。
 * 判断が要るか、gh で確かめられないか、記録がなければ(プロダクトが消えた、リポジトリを外したなど)、作業項目に CI の印を付け、push させない。
 * 記録がないと、人が選んだ進め方を読めず、CI のファイルの変更を止めるかを決められないため。記録がなければ、gh に問い合わせない。
 * 引いた名前が実行の名前と違えば(改名の後)、実行の名前が、確かめた行と同じ GitHub の ID を指すかも確かめる(`checkPushNameRepository`)。
 * push は実行の名前に向かうので、古い名前で作られた別のリポジトリに、確かめていない CI のまま push しないため。
 * 別のリポジトリを指すか、gh で引けなければ、同じく CI の印を付け、push させない。
 * 判断が要るとき以外の印は、リポジトリの行を指さない(`repositoryId` が null)。着手の確かめが、確かめ直して外す。
 * push してよければ、確かめた後の記録の結果と受け入れから、CI のファイルの変更を止めるかを決める(`holdsCiFiles`)。
 *
 * @param deps CI の確かめ、CI の記録の保存先、着手できない印の置き場、作業項目とプロダクトの保存先、GitHub のリポジトリの問い合わせ。
 * @returns 実行を受け取り、答えを返す関数。
 */
export function createCheckBeforePush(deps: {
  readonly checkCiExposure: CheckCiExposure;
  readonly records: Pick<CiExposureRecords, "findByName">;
  readonly blocks: Pick<StartBlocks, "set">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "list">;
  readonly github: Pick<GithubRepositories, "findByName">;
}): CheckBeforePush {
  return async (run) => {
    const { productId, repository } = runRepositoryTarget(deps, run);
    const find = () =>
      productId === null
        ? undefined
        : deps.records.findByName(productId, repository);
    const found = find();
    const outcome =
      found === undefined
        ? undefined
        : await deps.checkCiExposure({
            productId,
            fullName: repository,
            githubId: found.repository.githubId,
          });
    // 確かめが、新しい結果を書いたかもしれないので、読み直す。
    const record = outcome?.kind === "clear" ? find() : undefined;
    // 改名の後は、push の向かう実行の名前が、確かめた行と同じリポジトリを指すかも確かめる。
    const renamedAway =
      record !== undefined &&
      repository !== run.repository &&
      (
        await checkPushNameRepository(
          deps.github,
          run.repository,
          record.repository.githubId,
        )
      ).kind !== "same";
    if (record === undefined || renamedAway) {
      deps.blocks.set(run.workItemId, {
        reason: "ci_exposure",
        repositoryId:
          outcome?.kind === "needs_decision" ? outcome.repositoryId : null,
      });
      return BLOCKED;
    }
    return {
      kind: "clear",
      holdCiFiles: holdsCiFiles(record.check, record.acceptance),
    };
  };
}
