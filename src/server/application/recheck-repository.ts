import type { CheckRepository } from "@/server/application/check-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { GhFailure } from "@/server/domain/gh-failure";

export type RecheckRepository = (
  productId: string,
  repositoryId: string,
) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "unavailable";
      readonly failure: GhFailure;
    }
>;

/**
 * 画面の「確かめ直す」で、リポジトリを使えるかと、設定のファイルを、その場で確かめ直すユースケースを作る。
 *
 * 覚えた結果は使わず、GitHub に問い合わせて記録する(`checkRepository`)。使ってはいけなくても、結果として返す。行がその理由を出す。
 * 使ってよいと分かったら、そのリポジトリを使ってはいけない印をすぐ外し、設定のファイルを、取り込む間隔によらず、今すぐ読み直す。
 * 設定のファイルの記憶は忘れない。読み直せなければ、前の記憶が残る。
 * 読み直した結果がある(形が合っている)と分かったら、設定のファイルの印も外す。ないか壊れているときは、印をそのまま残す。
 * どちらの場合も、着手を確かめさせる(`onMayStart`)。
 * 設定のファイルを読み直すのは、git の錠の中で行う。着手の確かめと同じ複製を取り込むため。
 * gh で問い合わせられなければ、何も変えずに失敗の種類を返す。
 *
 * @param deps プロダクトの保存先、リポジトリの確かめ、設定のファイルの記憶、着手できない印の置き場、git の錠、着手を確かめさせる関数。
 * @returns プロダクトとリポジトリの行の ID を受け取り、結果を返す関数。プロダクトかリポジトリがなければ `not_found`、gh で問い合わせられなければ `unavailable`。
 */
export function createRecheckRepository(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly checkRepository: CheckRepository;
  readonly configs: Pick<RepositoryConfigs, "beginRound">;
  readonly blocks: Pick<StartBlocks, "clearAccess" | "clearConfig">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly onMayStart: () => void;
}): RecheckRepository {
  return async (productId, repositoryId) => {
    const row = deps.products
      .findById(productId)
      ?.repositories.find((candidate) => candidate.id === repositoryId);
    if (row === undefined) return { ok: false, reason: "not_found" };
    const checked = await deps.checkRepository(productId, row.fullName, {
      reuse: false,
    });
    if (checked.kind === "failed") {
      return { ok: false, reason: "unavailable", failure: checked.failure };
    }
    if (checked.kind === "allowed") {
      // 改名の後は、保存した名前と今の名前の両方で、印を探す。
      for (const name of new Set([row.fullName, checked.fullName])) {
        deps.blocks.clearAccess(name);
      }
      // 設定のファイルの記憶は、忘れずに、間隔によらず取り込み直して読み直す。
      // 忘れると、読み直す間に画面が読み直したとき、壊れているとないの表示が消え、取り込めなければ消えたままになる。
      // 読み出しは、SHA が同じなら、壊れているとあるの結果を読み直さないので、前の結果をそのまま使えて、変わっていれば新しい結果になる。
      const outcome = await deps.gitTurn(() =>
        deps.configs.beginRound().check(checked.fullName, { throttle: false }),
      );
      if (outcome.kind === "checked" && outcome.read.kind === "present") {
        deps.blocks.clearConfig(checked.fullName);
      }
    }
    deps.onMayStart();
    return { ok: true };
  };
}
