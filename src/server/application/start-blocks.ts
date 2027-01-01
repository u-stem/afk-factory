import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { ExtensionIssues } from "@/server/domain/extension-issue";
import { isOneOf } from "@/server/domain/is-one-of";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import {
  isDockerProblem,
  type StartBlocker,
  type StartBlockReason,
} from "@/server/domain/start-blocker";

/**
 * リポジトリを使ってはいけない印。着手待ちのタスクと、一時停止のタスクに付く。
 *
 * 確かめたリポジトリの名前(`repository`)を持つ。画面の「再確認」で使えると分かったときに、そのリポジトリの印をまとめて外すため。
 */
export type AccessBlock = {
  readonly reason: RepositoryDenial;
  readonly repository: string;
};

/**
 * 拡張リポジトリの印。`githubId` は、確かめた拡張リポジトリの GitHub の ID。
 *
 * 名前は持たない。消して同じ名前で作り直した別のリポジトリを、同じものと取り違えないため。
 * ID が分からない印はない。プロダクトに結んだ拡張リポジトリ(`ProductExtension`)は、いつも ID を持つため。
 */
export type ExtensionBlock =
  | { readonly reason: "extension_denied"; readonly githubId: string }
  | { readonly reason: "extension_unavailable"; readonly githubId: string }
  | {
      readonly reason: "extension_invalid";
      readonly githubId: string;
      readonly issues: ExtensionIssues;
    };

/**
 * 着手できない印。
 *
 * 設定のファイルの印は、読んだリポジトリの名前(`repository`)を持つ。設定の PR がマージされたときに、そのリポジトリの印をまとめて外すため。
 * 設定のファイルが壊れている印は、形が合わない場所と、上限を超えて持たなかった件数(`issues`)を持つ。詳細の画面が、どこを直すかを出すため。
 * 設定のファイルが、もうある印(`config_present`)と、同じリポジトリの別の初期設定が進んでいる印(`setup_in_progress`)は、初期設定のタスクだけが持つ。
 * 初期設定は、設定のファイルがないときだけ、リポジトリに1つずつ着手できる。`setup_in_progress` は、着手の確かめが付け外しし、回の終わりにも、今の待ちに揃える。
 * 拡張リポジトリの印は、拡張リポジトリの GitHub の ID(`githubId`)を持つ。作業するリポジトリのものではない。
 * 拡張リポジトリを結び直したときに、その拡張リポジトリの印をまとめて外し、確かめ直したときに、まとめて今の答えに揃えるため。
 * 使ってはいけない印(`extension_denied`)は、どの理由で使えないかを持たない。設定の画面の行が言うため。
 * 壊れている印(`extension_invalid`)は、悪いファイルと、上限を超えて持たなかった件数(`issues`)を持つ。
 * 待ちの印(`StartWait`)は、この型には入れない。確かめの印とは別に持つ(`StartBlocks`)。
 */
export type StartBlock =
  | { readonly reason: "missing_config"; readonly repository: string }
  | { readonly reason: "config_present"; readonly repository: string }
  | { readonly reason: "setup_in_progress"; readonly repository: string }
  | {
      readonly reason: "invalid_config";
      readonly repository: string;
      readonly issues: RepoConfigIssues;
    }
  | ExtensionBlock
  | AccessBlock;

// 待ちの印の理由の一覧。
const START_WAITS = [
  "investigation_backlog",
  "predecessor_unmerged",
  "ci_running",
  "repository_unsynced",
  "repository_busy",
  "pull_request_busy",
  "docker_busy",
  "docker_not_ready",
  "docker_login_missing",
  "docker_github_login",
] as const satisfies readonly StartBlockReason[];

/**
 * タスクが、着手を待つ理由。リポジトリを持たない印である。
 * 着手待ちのタスクでは、`predecessor_unmerged` と `ci_running` を、重なりの待ち(`repository_busy`、`pull_request_busy`、`docker_busy`)より先に付ける。
 *
 * - `investigation_backlog`: 確認待ちの調査が上限に達していて、調査に着手しない。人が結果を確認すると外れる
 * - `predecessor_unmerged`: 設計で分けたサブタスクが、ブロック元のサブタスクの PR のマージを待っていて、着手しない。前のサブタスクがすべてマージ後の CI 待ちか完了になると外れる
 * - `ci_running`: PR の先頭のコミットの CI が終わっていなくて、レビューに着手しない。CI が終わるか、待つ上限が過ぎると外れる
 * - `repository_unsynced`: リポジトリを取り込めなくて、設定のファイルを読めないので着手しない。取り込み直せたか、取り込まずに終わった回の後に外れる
 * - `repository_busy`: 同じリポジトリで PR を書く作業が上限(`parallelWrites`)に達していて、PR を書く作業を始めない。書く作業が上限より減ると外れる。同じ worktree の持ち主の実行が動いているときも、PR を書くかによらず始めず、その実行が終わると外れる
 * - `pull_request_busy`: 同じ PR で、書く作業が別の作業(書く作業か、レビュー)と重なるので、始めない。相手が終わると外れる
 * - `docker_busy`: VM を使う作業が上限(`parallelDockerRuns`)に達していて、VM を使う作業を始めない。リポジトリは問わない。使う作業が上限より減ると外れる
 * - `docker_not_ready`、`docker_login_missing`、`docker_github_login`: VM を使う準備が足りないので、VM を使う作業を始めない。人が準備を終えると、次の確かめで外れる
 */
type StartWait = (typeof START_WAITS)[number];

/**
 * 着手できない理由が、待ちの印のものかを答える。
 *
 * レビューのタスクに付く待ちの印のうち、CI と重なりの待ちは、人が何もしなくても外れる。
 * VM を使う準備の不足は、入れない。人が直すまで外れないので、レビューの元の PR を、人の出番から外さないため。
 * 開始日時の待ち(`scheduled`)は、入れない。待てば外れるが、1年近く先のこともあり、その間、レビューの元の PR を人の出番から外さないため。
 *
 * @param blocker 着手できない理由。
 */
export function isStartWait(blocker: StartBlocker): boolean {
  return isOneOf(START_WAITS, blocker) && !isDockerProblem(blocker);
}

/**
 * 着手できないタスクの印を、メモリに持つ。
 *
 * 印は2種類ある。
 * - 確かめの印: 設定のファイル、拡張リポジトリ、リポジトリを使ってはいけない理由の印。間隔を置いた確かめ直しの目印も兼ねる
 * - 待ちの印(`StartWait`): 調査の上限(`investigation_backlog`)、前のサブタスクのマージの待ち(`predecessor_unmerged`)、レビューの CI の待ち(`ci_running`)、リポジトリを取り込めないこと(`repository_unsynced`)、ほかの実行との重なりの待ち(`repository_busy`、`pull_request_busy`、`docker_busy`)、VM を使う準備の不足(`docker_not_ready`、`docker_login_missing`、`docker_github_login`)。リポジトリを持たない
 *
 * 2つは、別に持つ。待ちの印が確かめの印を置き換えると、待ちが解けたときに、間隔を置いていた確かめが、待たずにやり直されるため。
 * 画面と状態に出す理由(`reasonOf`)は、待ちの印を先にする。着手の確かめは、待ちの印のタスクの確かめを、飛ばすため。
 *
 * 着手のユースケースが付け外しし、ファクトリーの状態のユースケースが読む。
 * 設定の PR の取り込みは、マージされたリポジトリの設定のファイルの印を外す。
 * サーバーを起こし直すと消える。次の着手で調べ直すので、持ち越さなくてよい。
 */
export type StartBlocks = {
  /** タスクの確かめの印を返す。なければ undefined。待ちの印は返さない(`reasonOf`)。 */
  get(workItemId: string): StartBlock | undefined;
  /** タスクに確かめの印を付ける。前の確かめの印は置き換える。待ちの印は変えない。 */
  set(workItemId: string, block: StartBlock): void;
  /** タスクに、待ちの印を付ける。前の待ちの印は置き換える。確かめの印は変えない。 */
  setWait(workItemId: string, wait: StartWait): void;
  /** タスクの、待ちの印を外す。確かめの印は変えない。 */
  clearWait(workItemId: string): void;
  /** タスクの印を、確かめの印も待ちの印も、すべて外す。 */
  delete(workItemId: string): void;
  /** タスクに出す、着手できない理由。待ちの印があればそれ、なければ確かめの印の理由。印がなければ undefined。 */
  reasonOf(workItemId: string): StartBlockReason | undefined;
  /** リポジトリを使ってはいけない印のうち、`repository` のものを、すべて外す。設定のファイルと拡張リポジトリの印は外さない。名前は大文字と小文字を区別しない。 */
  clearAccess(repository: string): void;
  /**
   * 設定のファイルの印(ないものと壊れているもの)のうち、`repository` のものを、すべて外す。名前は大文字と小文字を区別しない。
   *
   * 初期設定のタスクの、設定のファイルがもうある印(`config_present`)は外さない。設定の PR がマージされて、その印が正しくなるため。
   */
  clearConfig(repository: string): void;
  /** 拡張リポジトリの印(使ってはいけないもの、取り込めないもの、壊れているもの)のうち、GitHub の ID が `githubId` のものを、すべて外す。 */
  clearExtension(githubId: string): void;
  /**
   * 拡張リポジトリの印のうち、GitHub の ID が `githubId` のものを、すべて `block` に置き換える。null なら外す。
   *
   * 印のないタスクには付けない。待ちの印は変えない。
   */
  replaceExtension(githubId: string, block: ExtensionBlock | null): void;
  /** 印のあるタスクと、出す理由(`reasonOf`)を、最初に印を付けた順に返す。 */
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
    case "extension_denied":
    case "extension_unavailable":
    case "extension_invalid":
      return "extension";
    default:
      return "access";
  }
}

/**
 * リポジトリを使ってはいけない印が付いているかを答える。
 *
 * @param block 着手できない印。なければ undefined。
 */
export function isAccessBlocked(
  block: Pick<StartBlock, "reason"> | undefined,
): boolean {
  return block !== undefined && startBlockKind(block) === "access";
}

/**
 * 空の、着手できない印の置き場を作る。
 *
 * @returns 着手、ファクトリーの状態、確かめ直し、設定の PR の取り込みのユースケースに、同じものを渡す置き場。
 */
export function createStartBlocks(): StartBlocks {
  // 印を付けた順に並べるため、確かめの印と待ちの印を、1つの表にまとめる。
  // 待ちの印がなければ、確かめの印は必ずある。どちらの印も外れたタスクは、表から除く。
  // タスクの組は、書き換えずに、置き換える。型が、2つの印の組み合わせを見分けるため。
  type Entry =
    | { readonly wait: StartWait; readonly check: StartBlock | undefined }
    | { readonly wait: null; readonly check: StartBlock };
  const entries = new Map<string, Entry>();
  const reasonOfEntry = (entry: Entry): StartBlockReason =>
    entry.wait ?? entry.check.reason;
  // 確かめの印だけを外す。待ちの印があれば残し、なければタスクごと除く。
  const dropCheck = (workItemId: string, entry: Entry) => {
    if (entry.wait === null) {
      entries.delete(workItemId);
    } else {
      entries.set(workItemId, { wait: entry.wait, check: undefined });
    }
  };
  const setCheck = (workItemId: string, block: StartBlock) => {
    const wait = entries.get(workItemId)?.wait ?? null;
    entries.set(
      workItemId,
      wait === null ? { wait: null, check: block } : { wait, check: block },
    );
  };
  // `matches` に合う確かめの印を、`block` に置き換える。null なら外す。
  const replaceChecks = (
    matches: (check: StartBlock) => boolean,
    block: StartBlock | null,
  ) => {
    for (const [workItemId, entry] of entries) {
      if (entry.check === undefined || !matches(entry.check)) continue;
      if (block === null) dropCheck(workItemId, entry);
      else setCheck(workItemId, block);
    }
  };
  // 作業するリポジトリの印が、`repository` のものか。拡張リポジトリの印は、名前を持たないので、合わない。
  const isOfRepository = (check: StartBlock, repository: string) =>
    "repository" in check &&
    check.repository.toLowerCase() === repository.toLowerCase();
  // 拡張リポジトリの印が、GitHub の ID が `githubId` のものか。
  const isOfExtension = (check: StartBlock, githubId: string) =>
    "githubId" in check && check.githubId === githubId;
  return {
    get: (workItemId) => entries.get(workItemId)?.check,
    set: setCheck,
    setWait: (workItemId, wait) => {
      entries.set(workItemId, {
        wait,
        check: entries.get(workItemId)?.check,
      });
    },
    clearWait: (workItemId) => {
      const entry = entries.get(workItemId);
      if (entry === undefined) return;
      if (entry.check === undefined) {
        entries.delete(workItemId);
      } else {
        entries.set(workItemId, { wait: null, check: entry.check });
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
      replaceChecks(
        (check) => isAccessBlocked(check) && isOfRepository(check, repository),
        null,
      );
    },
    // 設定のファイルの印のうち、ないものと壊れているものだけを外す。もうある印と、別の初期設定が進んでいる印は残す。
    clearConfig: (repository) => {
      replaceChecks(
        (check) =>
          (check.reason === "missing_config" ||
            check.reason === "invalid_config") &&
          isOfRepository(check, repository),
        null,
      );
    },
    clearExtension: (githubId) => {
      replaceChecks((check) => isOfExtension(check, githubId), null);
    },
    replaceExtension: (githubId, block) => {
      replaceChecks((check) => isOfExtension(check, githubId), block);
    },
    list: () =>
      [...entries].map(([workItemId, entry]) => ({
        workItemId,
        reason: reasonOfEntry(entry),
      })),
  };
}
