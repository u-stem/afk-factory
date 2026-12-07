import type { Clock } from "@/server/application/ports/clock";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { Preparation } from "@/server/domain/repository-preparation";

export type SyncPreparationPullRequests = () => Promise<void>;

type SyncPreparationDeps = {
  readonly preparations: Pick<PreparationRecords, "list" | "update">;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  /** 設定のファイルの確かめの記憶。着手の確かめと同じものを渡す。 */
  readonly configs: Pick<RepositoryConfigs, "forget">;
  /** 着手できない印の置き場。着手の確かめと同じものを渡す。 */
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  readonly clock: Clock;
  /** マージされた後に呼ぶ。設定のファイルを待っていた作業項目に、次の間隔を待たずに着手するため。 */
  readonly onMayStart: () => void;
};

/**
 * 設定の PR の状態を取り込むユースケースを作る。
 *
 * PR 確認待ちの試みごとに、PR の状態を読む。
 * マージされていれば、試みを済みにする。続けて、そのリポジトリを使う作業項目の、設定のファイルの印(ないものと壊れているもの)を外し、設定のファイルの確かめの記憶を忘れ、着手の確かめを頼む。
 * 古い「ない」の記憶と印のまま、確かめ直しの間隔を待たないため。
 * マージせずに閉じられていれば、試みをやめたにする。自動では作り直さない。
 * どちらも、取り込んだ時刻を終わった時刻として書く。
 * 開いている PR と、読めなかった PR の試みは変えない。読めなかった PR は、次の回にまた読む。
 * 書き換えは、試みがまだ PR 確認待ちのときだけ行う。負けたら、印も記憶も変えない。
 *
 * @param deps リポジトリの準備の保存先、PR の状態、設定のファイルの確かめの記憶、着手できない印の置き場、時刻、着手の催促。
 * @returns PR 確認待ちの試みを順に調べ、終わるまで待つ関数。
 */
export function createSyncPreparationPullRequests(
  deps: SyncPreparationDeps,
): SyncPreparationPullRequests {
  return async () => {
    for (const preparation of deps.preparations.list()) {
      if (preparation.state === "in_review") {
        await syncPreparation(deps, preparation);
      }
    }
  };
}

async function syncPreparation(
  deps: SyncPreparationDeps,
  preparation: Preparation,
): Promise<void> {
  const { prNumber, fullName } = preparation;
  if (prNumber === null) return;
  const state = await deps.pullRequests.state(fullName, prNumber);
  if (state !== "merged" && state !== "closed") return;
  const now = deps.clock.now();
  const finished = deps.preparations.update(preparation.id, "in_review", {
    state: state === "merged" ? "done" : "dismissed",
    finishedAt: now,
    updatedAt: now,
  });
  if (!finished || state !== "merged") return;
  deps.blocks.clearConfig(fullName);
  deps.configs.forget(fullName);
  deps.onMayStart();
}
