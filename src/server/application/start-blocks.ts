import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import type { StartBlockReason } from "@/server/domain/start-blocker";

/**
 * リポジトリを使ってはいけない印と、CI の判断が要る印。待機中の項目と、一時停止の項目に付く。
 *
 * 使ってはいけない印は、確かめたリポジトリの名前(`repository`)を持つ。画面の「確かめ直す」で使えると分かったときに、そのリポジトリの印をまとめて外すため。
 * CI の印は、確かめたリポジトリの行の ID(`repositoryId`)を持つ。受け入れと確かめ直しで、そのリポジトリの印をまとめて外すため。
 * 保存した行のないリポジトリでは null。
 */
export type AccessBlock =
  | { readonly reason: RepositoryDenial; readonly repository: string }
  | { readonly reason: "ci_exposure"; readonly repositoryId: string | null };

/**
 * 着手できない印。
 *
 * 設定のファイルの印は、読んだリポジトリの名前(`repository`)を持つ。設定の PR がマージされたときに、そのリポジトリの印をまとめて外すため。
 * 設定のファイルが壊れている印は、形が合わない場所と、上限を超えて持たなかった件数(`issues`)を持つ。詳細の画面が、どこを直すかを出すため。
 * 設定のファイルが、もうある印(`config_present`)と、同じリポジトリの別の初期設定が進んでいる印(`setup_in_progress`)は、初期設定の項目だけが持つ。
 * 初期設定は、設定のファイルがないときだけ、リポジトリに1つずつ着手できる。`setup_in_progress` は、着手の確かめが毎回付け外しする。
 */
type StartBlock =
  | { readonly reason: "missing_config"; readonly repository: string }
  | { readonly reason: "config_present"; readonly repository: string }
  | { readonly reason: "setup_in_progress"; readonly repository: string }
  | {
      readonly reason: "invalid_config";
      readonly repository: string;
      readonly issues: RepoConfigIssues;
    }
  | AccessBlock;

/**
 * 着手できない作業項目の印を、メモリに持つ。
 *
 * 着手のユースケースが付け外しし、ファクトリーの状態のユースケースが読む。
 * CI の受け入れと確かめ直しのユースケースは、そのリポジトリの CI の印を外す。
 * 設定の PR の取り込みは、マージされたリポジトリの設定のファイルの印を外す。
 * サーバーを起こし直すと消える。次の着手で調べ直すので、持ち越さなくてよい。
 */
export type StartBlocks = {
  /** 作業項目の印を返す。なければ undefined。 */
  get(workItemId: string): StartBlock | undefined;
  /** 作業項目に印を付ける。前の印は置き換える。 */
  set(workItemId: string, block: StartBlock): void;
  delete(workItemId: string): void;
  /** CI の印のうち、行の ID が `repositoryId` のリポジトリのものを、すべて外す。 */
  clearCiExposure(repositoryId: string): void;
  /** リポジトリを使ってはいけない印のうち、`repository` のものを、すべて外す。設定のファイルの印は外さない。名前は大文字と小文字を区別しない。 */
  clearAccess(repository: string): void;
  /**
   * 設定のファイルの印(ないものと壊れているもの)のうち、`repository` のものを、すべて外す。名前は大文字と小文字を区別しない。
   *
   * 初期設定の項目の、設定のファイルがもうある印(`config_present`)は外さない。設定の PR がマージされて、その印が正しくなるため。
   */
  clearConfig(repository: string): void;
  /** 印のある作業項目と理由を、最初に印を付けた順に返す。 */
  list(): readonly {
    readonly workItemId: string;
    readonly reason: StartBlockReason;
  }[];
};

/**
 * 空の、着手できない印の置き場を作る。
 *
 * @returns 着手、ファクトリーの状態、CI の受け入れと確かめ直し、設定の PR の取り込みのユースケースに、同じものを渡す置き場。
 */
export function createStartBlocks(): StartBlocks {
  const blocks = new Map<string, StartBlock>();
  return {
    get: (workItemId) => blocks.get(workItemId),
    set: (workItemId, block) => {
      blocks.set(workItemId, block);
    },
    delete: (workItemId) => {
      blocks.delete(workItemId);
    },
    clearCiExposure: (repositoryId) => {
      for (const [workItemId, block] of blocks) {
        if (
          block.reason === "ci_exposure" &&
          block.repositoryId === repositoryId
        ) {
          blocks.delete(workItemId);
        }
      }
    },
    clearAccess: (repository) => {
      const name = repository.toLowerCase();
      for (const [workItemId, block] of blocks) {
        if (
          "repository" in block &&
          block.reason !== "missing_config" &&
          block.reason !== "invalid_config" &&
          block.reason !== "config_present" &&
          block.reason !== "setup_in_progress" &&
          block.repository.toLowerCase() === name
        ) {
          blocks.delete(workItemId);
        }
      }
    },
    clearConfig: (repository) => {
      const name = repository.toLowerCase();
      for (const [workItemId, block] of blocks) {
        if (
          (block.reason === "missing_config" ||
            block.reason === "invalid_config") &&
          block.repository.toLowerCase() === name
        ) {
          blocks.delete(workItemId);
        }
      }
    },
    list: () =>
      [...blocks].map(([workItemId, { reason }]) => ({ workItemId, reason })),
  };
}
