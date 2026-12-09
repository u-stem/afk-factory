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
 * 調査の項目の、結果確認待ちの調査が上限に達している印(`investigation_backlog`)は、この型には入れない。確かめの印とは別に持つ(`StartBlocks`)。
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
 * 印は2種類ある。
 * - 確かめの印: 設定のファイル、拡張リポジトリ、リポジトリを使ってはいけない理由の印。間隔を置いた確かめ直しの目印も兼ねる
 * - 調査の上限の印(`investigation_backlog`): 結果確認待ちの調査が上限に達していて、調査に着手しない印。リポジトリを持たない
 *
 * 2つは、別に持つ。上限の印が確かめの印を置き換えると、上限が空いたときに、間隔を置いていた確かめが、待たずにやり直されるため。
 * 画面と状態に出す理由(`reasonOf`)は、上限の印を先にする。着手の確かめは、上限の印の項目の確かめを、飛ばすため。
 *
 * 着手のユースケースが付け外しし、ファクトリーの状態のユースケースが読む。
 * 設定の PR の取り込みは、マージされたリポジトリの設定のファイルの印を外す。
 * サーバーを起こし直すと消える。次の着手で調べ直すので、持ち越さなくてよい。
 */
export type StartBlocks = {
  /** 作業項目の確かめの印を返す。なければ undefined。調査の上限の印は返さない(`reasonOf`)。 */
  get(workItemId: string): StartBlock | undefined;
  /** 作業項目に確かめの印を付ける。前の確かめの印は置き換える。調査の上限の印は変えない。 */
  set(workItemId: string, block: StartBlock): void;
  /** 作業項目に、調査の上限の印を付ける。確かめの印は変えない。 */
  setBacklog(workItemId: string): void;
  /** 作業項目の、調査の上限の印を外す。確かめの印は変えない。 */
  clearBacklog(workItemId: string): void;
  /** 作業項目の印を、確かめの印も調査の上限の印も、すべて外す。 */
  delete(workItemId: string): void;
  /** 作業項目に出す、着手できない理由。調査の上限の印があればそれ、なければ確かめの印の理由。印がなければ undefined。 */
  reasonOf(workItemId: string): StartBlockReason | undefined;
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
  /** 印のある作業項目と、出す理由(`reasonOf`)を、最初に印を付けた順に返す。 */
  list(): readonly {
    readonly workItemId: string;
    readonly reason: StartBlockReason;
  }[];
};

/**
 * 確かめの印の分類。リポジトリを使ってはいけない印は、設定のファイルと拡張リポジトリの印のどちらでもないもの。
 *
 * 間隔を置いて確かめ直す仕組みは、それぞれ、自分の分類の印だけを見る。別の分類の印のために、確かめを飛ばさないため。
 *
 * @param block 着手できない印。
 */
export function startBlockKind(
  block: Pick<StartBlock, "reason">,
): "access" | "config" | "extension" {
  switch (block.reason) {
    case "missing_config":
    case "invalid_config":
    case "config_present":
    case "setup_in_progress":
      return "config";
    case "extension_unavailable":
    case "extension_invalid":
      return "extension";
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
  // 印を付けた順に並べるため、確かめの印と調査の上限の印を、1つの表にまとめる。
  // 調査の上限の印がなければ、確かめの印は必ずある。どちらの印も外れた項目は、表から除く。
  // 項目の組は、書き換えずに、置き換える。型が、2つの印の組み合わせを見分けるため。
  type Entry =
    | { readonly backlog: true; readonly check: StartBlock | undefined }
    | { readonly backlog: false; readonly check: StartBlock };
  const entries = new Map<string, Entry>();
  const reasonOfEntry = (entry: Entry): StartBlockReason =>
    entry.backlog ? "investigation_backlog" : entry.check.reason;
  // 確かめの印だけを外す。上限の印があれば残し、なければ項目ごと除く。
  const dropCheck = (workItemId: string, entry: Entry) => {
    if (entry.backlog) {
      entries.set(workItemId, { backlog: true, check: undefined });
    } else {
      entries.delete(workItemId);
    }
  };
  const clearChecks = (
    kind: "access" | "extension" | "config",
    repository: string,
    only?: ReadonlySet<StartBlockReason>,
  ) => {
    const name = repository.toLowerCase();
    for (const [workItemId, entry] of entries) {
      const { check } = entry;
      if (
        check !== undefined &&
        startBlockKind(check) === kind &&
        (only === undefined || only.has(check.reason)) &&
        check.repository.toLowerCase() === name
      ) {
        dropCheck(workItemId, entry);
      }
    }
  };
  return {
    get: (workItemId) => entries.get(workItemId)?.check,
    set: (workItemId, block) => {
      entries.set(
        workItemId,
        entries.get(workItemId)?.backlog === true
          ? { backlog: true, check: block }
          : { backlog: false, check: block },
      );
    },
    setBacklog: (workItemId) => {
      entries.set(workItemId, {
        backlog: true,
        check: entries.get(workItemId)?.check,
      });
    },
    clearBacklog: (workItemId) => {
      const entry = entries.get(workItemId);
      if (entry === undefined) return;
      if (entry.check === undefined) {
        entries.delete(workItemId);
      } else {
        entries.set(workItemId, { backlog: false, check: entry.check });
      }
    },
    delete: (workItemId) => {
      entries.delete(workItemId);
    },
    reasonOf: (workItemId) => {
      const entry = entries.get(workItemId);
      return entry === undefined ? undefined : reasonOfEntry(entry);
    },
    clearAccess: (repository) => {
      clearChecks("access", repository);
    },
    // 設定のファイルの印のうち、ないものと壊れているものだけを外す。もうある印と、別の初期設定が進んでいる印は残す。
    clearConfig: (repository) => {
      clearChecks(
        "config",
        repository,
        new Set<StartBlockReason>(["missing_config", "invalid_config"]),
      );
    },
    clearExtension: (repository) => {
      clearChecks("extension", repository);
    },
    list: () =>
      [...entries].map(([workItemId, entry]) => ({
        workItemId,
        reason: reasonOfEntry(entry),
      })),
  };
}
