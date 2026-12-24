import type { CheckRepository } from "@/server/application/check-repository";
import type {
  ConfigCheckOutcome,
  RepositoryConfigs,
} from "@/server/application/repository-configs";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { GhFailure } from "@/server/domain/gh-failure";

type SyncDeps = {
  readonly configs: Pick<RepositoryConfigs, "beginRound">;
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
};

/**
 * 使ってよいと確かめたリポジトリの設定のファイルを、取り込む間隔によらず、今すぐ読み直す。
 *
 * 記憶は忘れずに読み直す。忘れると、読み直す間に画面が読み直したとき、壊れているとないの表示が消え、取り込めなければ消えたままになる。
 * 読み出しは、SHA が同じなら、壊れているとあるの結果を読み直さないので、前の結果をそのまま使えて、変わっていれば新しい結果になる。
 * 形が合っていれば、設定のファイルの印を外す。残すと、取り込んだばかりのリポジトリを着手の確かめが取り込み直さず、着手が遅れるため。
 * 着手の確かめと同じ複製を取り込むので、git の錠の中で行う。
 *
 * @param deps 設定のファイルの記憶、着手できない印の置き場、git の錠。
 * @param fullName 確かめた答えの、今の正式な名前。
 * @returns 読んだ結果か、取り込めなかったこと。
 */
export async function syncConfig(
  deps: SyncDeps,
  fullName: string,
): Promise<ConfigCheckOutcome> {
  const outcome = await deps.gitTurn(() =>
    deps.configs.beginRound().check(fullName, { throttle: false }),
  );
  if (outcome.kind === "checked" && outcome.read.kind === "present") {
    deps.blocks.clearConfig(fullName);
  }
  return outcome;
}

/** `failed` は、gh で問い合わせられなかったこと。`denied` は、使ってはいけないリポジトリなので、取り込まなかったこと。 */
type RefreshConfigOutcome =
  | ConfigCheckOutcome
  | { readonly kind: "denied" }
  | { readonly kind: "failed"; readonly failure: GhFailure };

export type RefreshConfig = (
  productId: string,
  fullName: string,
) => Promise<RefreshConfigOutcome>;

/**
 * リポジトリを使ってよいか確かめてから、設定のファイルを読み直すものを作る。
 *
 * 確かめは着手の前と同じで、最近の結果があれば使い回す。改名や移動の後に、別のリポジトリのファイルを読まないためである。
 *
 * @param deps リポジトリの確かめと、`syncConfig` が使うもの。
 * @returns プロダクトの ID と、登録した行の名前を受け取り、読み直した結果を返す関数。
 */
export function createRefreshConfig(
  deps: SyncDeps & { readonly checkRepository: CheckRepository },
): RefreshConfig {
  return async (productId, fullName) => {
    const checked = await deps.checkRepository(productId, fullName);
    if (checked.kind === "denied") return { kind: "denied" };
    if (checked.kind === "failed") return checked;
    return syncConfig(deps, checked.fullName);
  };
}
