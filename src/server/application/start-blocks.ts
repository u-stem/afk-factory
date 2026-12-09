import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { ExtensionIssues } from "@/server/domain/extension-issue";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import type { StartBlockReason } from "@/server/domain/start-blocker";

/**
 * リポジトリを使ってはいけない印。待機中の項目と、一時停止の項目に付く。
 *
 * 確かめたリポジトリの名前(`repository`)を持つ。画面の「再確認」で使えると分かったときに、そのリポジトリの印をまとめて外すため。
 */
export type AccessBlock = {
  readonly reason: RepositoryDenial;
  readonly repository: string;
};

/**
 * 着手できない印。
 *
 * 設定のファイルの印は、読んだリポジトリの名前(`repository`)を持つ。設定の PR がマージされたときに、そのリポジトリの印をまとめて外すため。
 * 設定のファイルが壊れている印は、形が合わない場所と、上限を超えて持たなかった件数(`issues`)を持つ。詳細の画面が、どこを直すかを出すため。
 * 設定のファイルが、もうある印(`config_present`)と、同じリポジトリの別の初期設定が進んでいる印(`setup_in_progress`)は、初期設定の項目だけが持つ。
 * 初期設定は、設定のファイルがないときだけ、リポジトリに1つずつ着手できる。`setup_in_progress` は、着手の確かめが毎回付け外しする。
 * 拡張リポジトリの印は、拡張リポジトリの名前(`repository`)を持つ。作業するリポジトリではない。
 * 拡張リポジトリを結び直したときと、確かめ直して通ったときに、その拡張リポジトリの印をまとめて外すため。
 * 壊れている印(`extension_invalid`)は、悪いファイルと、上限を超えて持たなかった件数(`issues`)を持つ。
 * 調査の項目の、結果確認待ちの調査が上限に達している印(`investigation_backlog`)は、リポジトリを持たない。これも、着手の確かめが毎回付け外しする。
 */
type StartBlock =
  | { readonly reason: "missing_config"; readonly repository: string }
  | { readonly reason: "config_present"; readonly repository: string }
  | { readonly reason: "setup_in_progress"; readonly repository: string }
  | { readonly reason: "investigation_backlog" }
  | {
      readonly reason: "invalid_config";
      readonly repository: string;
      readonly issues: RepoConfigIssues;
    }
  | { readonly reason: "extension_unavailable"; readonly repository: string }
  | {
      readonly reason: "extension_invalid";
      readonly repository: string;
      readonly issues: ExtensionIssues;
    }
  | AccessBlock;

/**
 * 着手できない作業項目の印を、メモリに持つ。
 *
 * 着手のユースケースが付け外しし、ファクトリーの状態のユースケースが読む。
 * 設定の PR の取り込みは、マージされたリポジトリの設定のファイルの印を外す。
 * サーバーを起こし直すと消える。次の着手で調べ直すので、持ち越さなくてよい。
 */
export type StartBlocks = {
  /** 作業項目の印を返す。なければ undefined。 */
  get(workItemId: string): StartBlock | undefined;
  /** 作業項目に印を付ける。前の印は置き換える。 */
  set(workItemId: string, block: StartBlock): void;
  delete(workItemId: string): void;
  /** リポジトリを使ってはいけない印のうち、`repository` のものを、すべて外す。設定のファイルと拡張リポジトリの印は外さない。名前は大文字と小文字を区別しない。 */
  clearAccess(repository: string): void;
  /**
   * 設定のファイルの印(ないものと壊れているもの)のうち、`repository` のものを、すべて外す。名前は大文字と小文字を区別しない。
   *
   * 初期設定の項目の、設定のファイルがもうある印(`config_present`)は外さない。設定の PR がマージされて、その印が正しくなるため。
   */
  clearConfig(repository: string): void;
  /** 拡張リポジトリの印(取り込めないものと壊れているもの)のうち、`repository` のものを、すべて外す。名前は大文字と小文字を区別しない。 */
  clearExtension(repository: string): void;
  /** 印のある作業項目と理由を、最初に印を付けた順に返す。 */
  list(): readonly {
    readonly workItemId: string;
    readonly reason: StartBlockReason;
  }[];
};

/**
 * 印の分類。リポジトリを使ってはいけない印は、設定のファイルと拡張リポジトリと調査の上限の印のどれでもないもの。
 * 調査の上限の印(`backlog`)は、リポジトリを持たず、着手の確かめが毎回付け外しする。
 *
 * 間隔を置いて確かめ直す仕組みは、それぞれ、自分の分類の印だけを見る。別の分類の印のために、確かめを飛ばさないため。
 *
 * @param block 着手できない印。
 */
export function startBlockKind(
  block: Pick<StartBlock, "reason">,
): "access" | "config" | "extension" | "backlog" {
  switch (block.reason) {
    case "missing_config":
    case "invalid_config":
    case "config_present":
    case "setup_in_progress":
      return "config";
    case "extension_unavailable":
    case "extension_invalid":
      return "extension";
    case "investigation_backlog":
      return "backlog";
    default:
      return "access";
  }
}

/**
 * 空の、着手できない印の置き場を作る。
 *
 * @returns 着手、ファクトリーの状態、確かめ直し、設定の PR の取り込みのユースケースに、同じものを渡す置き場。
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
    clearAccess: (repository) => {
      const name = repository.toLowerCase();
      for (const [workItemId, block] of blocks) {
        if (
          block.reason !== "investigation_backlog" &&
          startBlockKind(block) === "access" &&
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
    clearExtension: (repository) => {
      const name = repository.toLowerCase();
      for (const [workItemId, block] of blocks) {
        if (
          block.reason !== "investigation_backlog" &&
          startBlockKind(block) === "extension" &&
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
