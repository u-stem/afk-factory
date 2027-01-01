import { isOneOf } from "@/server/domain/is-one-of";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 着手の確かめが付ける印の理由。設定のファイルがないか壊れていること、拡張リポジトリを読めないか壊れていること、リポジトリを使ってはいけない理由。
 *
 * `config_present` と `setup_in_progress` は初期設定のタスクだけが持つ。
 * `config_present` は、設定のファイルが、もうあること。
 * `setup_in_progress` は、同じリポジトリの別の初期設定のタスクが、もう進んでいること。
 * `extension_denied` は、プロダクトの拡張リポジトリを使ってはいけないこと(見つからない、持ち主が違う、push の権限がない、アーカイブされた)。人が直すまで解けない。
 * `extension_unavailable` は、使ってよい拡張リポジトリを取り込めないこと。通信の失敗などの一時的な理由が多い。コミットが1つもないことも含む。
 * `extension_invalid` は、拡張リポジトリの中身が、読めないか形に合わないこと。
 * `investigation_backlog` は調査のタスクだけが持つ。確認待ちの調査が上限に達していて、人が結果を確認するまで着手しないこと。
 * `predecessor_unmerged` は設計で分けたサブタスクだけが持つ。ブロック元のサブタスクの PR が、まだすべてはマージされていなくて、着手しないこと。
 * `ci_running` はレビューのタスクだけが持つ。PR の先頭のコミットの CI が終わっていなくて、終わるのを待っていること。
 * `repository_unsynced` は、リポジトリを取り込めなくて、設定のファイルを読めないこと。通信の失敗などの一時的な理由が多く、次の回に取り込み直す。
 * `repository_busy` は、同じリポジトリで PR を書く作業が上限(`parallelWrites`)に達していて、減るのを待っていること。同じ worktree の持ち主の実行が動いていて、終わるのを待つときも、この印にする。この場合は、PR を書かない作業も持つ。
 * `pull_request_busy` は、レビューと、PR を書く作業が持つ。同じ PR を、書く作業どうしか、レビューと書く作業が直さないよう、相手が終わるのを待っていること。
 * `docker_busy` は、VM を使う作業が上限(`parallelDockerRuns`)に達していて、減るのを待っていること。
 * `docker_not_ready` は、VM を使う作業なのに、VM の道具(Docker Sandboxes)が入っていないか、Docker にログインしていないこと。人が直すまで解けない。
 * `docker_login_missing` は、VM の道具は使えるが、VM で使う Claude にログインしていないこと。人が直すまで解けない。
 * `docker_github_login` は、VM の道具に、GitHub の認証が全体用として登録されていること。どの VM からの通信にも付き、エージェントがその権限で GitHub を操作できるため。人が消すまで解けない。
 */
export type StartBlockReason =
  | "missing_config"
  | "invalid_config"
  | "config_present"
  | "setup_in_progress"
  | "extension_denied"
  | "extension_unavailable"
  | "extension_invalid"
  | "investigation_backlog"
  | "predecessor_unmerged"
  | "ci_running"
  | "repository_unsynced"
  | "repository_busy"
  | "pull_request_busy"
  | "docker_busy"
  | "docker_not_ready"
  | "docker_login_missing"
  | "docker_github_login"
  | RepositoryDenial;

// ほかの実行を待つ印の一覧。人が何もしなくても、その実行が終わると外れる。
const OVERLAP_BLOCKS = [
  "repository_busy",
  "pull_request_busy",
  "docker_busy",
] as const satisfies readonly StartBlockReason[];

// VM を使う作業を、始められない準備の不足の一覧。
const DOCKER_PROBLEMS = [
  "docker_not_ready",
  "docker_login_missing",
  "docker_github_login",
] as const satisfies readonly StartBlockReason[];

/** VM を使う作業を、始められない準備の不足。人が直すまで解けない。 */
export type DockerProblem = (typeof DOCKER_PROBLEMS)[number];

/**
 * 着手できない理由が、VM を使う準備の不足かを答える。
 *
 * @param reason 着手できない理由。なければ null か undefined。
 */
export function isDockerProblem(
  reason: StartBlocker | null | undefined,
): reason is DockerProblem {
  return isOneOf(DOCKER_PROBLEMS, reason);
}

// 着手待ちのタスクにだけ答える印の一覧。一時停止と入力待ちのタスクの続きは、これらに止められない。
const TODO_ONLY_BLOCKS = [
  "missing_config",
  "invalid_config",
  "config_present",
  "setup_in_progress",
  "extension_denied",
  "extension_unavailable",
  "extension_invalid",
  "investigation_backlog",
  "predecessor_unmerged",
  "ci_running",
  "repository_unsynced",
] as const satisfies readonly StartBlockReason[];

/** 枠が空いていても始められない、作業どうしの重なりか、VM を使う準備の不足。 */
export type PlacementWait = (typeof OVERLAP_BLOCKS)[number] | DockerProblem;

/**
 * 着手できない理由が、`PlacementWait` かを答える。
 *
 * @param reason 着手できない理由。なければ null か undefined。
 */
export function isPlacementWait(
  reason: StartBlocker | null | undefined,
): reason is PlacementWait {
  return isOneOf(OVERLAP_BLOCKS, reason) || isDockerProblem(reason);
}

/**
 * タスクに着手できない理由と、一時停止のタスクを再開できない理由と、入力待ちのタスクを続けられない理由。
 *
 * `scheduled` は、開始日時がまだ来ていなくて、時刻が来るのを待っていること。印は付けず、時刻から決める。サーバーを起こし直しても変わらない。
 */
export type StartBlocker =
  | "no_product"
  | "no_repository"
  | "repository_not_chosen"
  | "scheduled"
  | StartBlockReason;

/**
 * タスクに、着手できない理由を答える。
 *
 * 着手待ちのタスクは、状態、プロダクト、プロダクトのリポジトリの数、使うリポジトリ、開始日時、着手の確かめの印の順に確かめる。
 * 人が決めるもの(プロダクトとリポジトリ)は、開始日時より先に答える。決めないままだと、時刻が来ても始まらないため。
 * 着手の確かめの印は、開始日時より後にする。時刻が来るまでは確かめないので、残っている印は古いため。
 * 一時停止と入力待ちのタスクには、再開か続きの前の確かめが付けた、リポジトリを使ってはいけない印と、ほかの実行を待つ印(`OVERLAP_BLOCKS`)と、VM を使う準備の不足(`isDockerProblem`)だけを答える。
 * 確認待ちのタスクには、ほかの実行を待つ印と、VM を使う準備の不足だけを答える。並んでいる修正依頼が始まるのを、待っているためである。
 * 拡張リポジトリの印は、一時停止と入力待ちのタスクには答えない。どちらの実行も、準備のときに決めたコミットで続くため。
 *
 * @param input タスクの状態と、着手の判定に使う値。
 * @returns 着手できない理由。着手待ちでも一時停止でもないか、着手できれば null。
 */
export function startBlocker(input: {
  readonly status: WorkItemStatus;
  /** 効いているプロダクトのリポジトリの表記。プロダクトがなければ undefined。 */
  readonly productRepositories: readonly string[] | undefined;
  /** 実際に使うリポジトリ。未定なら null。 */
  readonly repository: string | null;
  /** 開始日時が、まだ来ていないか(`waitsForStartAfter`)。 */
  readonly waitsForStartAfter: boolean;
  /** 着手の確かめが付けた印の理由。印がなければ null。 */
  readonly block: StartBlockReason | null;
}): StartBlocker | null {
  if (input.status === "paused" || input.status === "awaiting_input") {
    return isOneOf(TODO_ONLY_BLOCKS, input.block) ? null : input.block;
  }
  if (input.status === "in_review") {
    return isPlacementWait(input.block) ? input.block : null;
  }
  if (input.status !== "todo") return null;
  if (input.productRepositories === undefined) return "no_product";
  if (input.productRepositories.length === 0) return "no_repository";
  if (input.repository === null) return "repository_not_chosen";
  if (input.waitsForStartAfter) return "scheduled";
  return input.block;
}
