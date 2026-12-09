import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { RunStop } from "@/server/application/run-control";
import {
  type PinnedExtension,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * 失敗で worktree を片付ける前に、作業を残すための worktree。作ったか、引き継いだときだけ持つ。
 *
 * `base` は、残す patch の起点。実行が足した変更だけを残すため、範囲の起点(`RunContext.base`)を使う。
 */
export type Workspace = { worktree: string; base: string } | null;

/** 1回の流れで決まる値。手順ごとの関数が受け取る。 */
export type RunFlow = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  readonly item: WorkItem;
  readonly stop: RunStop;
  /** 流れを始めた時の設定。再開したときは、再開した時の設定。 */
  readonly settings: FactorySettings;
  readonly workspace: { current: Workspace };
};

/** 準備で決まり、セッションを開くのに使う値。 */
export type PreparedRun = {
  readonly sha: string;
  /** この実行が足したコミットの範囲の起点。 */
  readonly base: string;
  /** `default_branch` を足す前に準備した実行を再開したときは null。 */
  readonly defaultBranch: string | null;
  readonly worktree: string;
  /** 着手のコミットから読んだ設定。初期設定の項目は、まだないので null。 */
  readonly config: RepoConfig | null;
  /** プロダクトの拡張リポジトリと、準備のときに決めたコミット。結んでいなければ null。 */
  readonly extension: PinnedExtension | null;
  readonly usage: RunUsage;
};

/**
 * 失敗した実行に書く変更を作る。
 *
 * 検証が通らなかった失敗だけが、検証の名前を持つ。直しの途中で書いた名前を残さない。
 *
 * @param failure 失敗の種類。
 * @param detail 失敗の詳細。後始末の失敗を足した文。
 * @param finishedAt 終わった時刻。
 */
export function failureChanges(
  failure: RunFailure,
  detail: string,
  finishedAt: Date,
): RunChanges {
  return {
    result: "failed",
    failureKind: failure.kind,
    failureDetail: detail,
    ...(failure.kind === "checks_failed" ? {} : { failedCheck: null }),
    finishedAt,
  };
}

/**
 * 着手のコミットから、設定のファイルを読む。
 *
 * 読めなければ、準備の失敗にする。
 *
 * @param flow 実行の流れ。
 * @param sha 設定を読むコミット。
 * @returns 設定。
 */
export async function readConfig(
  flow: RunFlow,
  sha: string,
): Promise<RepoConfig> {
  const read = flow.deps.parseRepoConfig(
    await flow.deps.git.readFile(flow.run.repository, sha, CONFIG_PATH),
  );
  flow.stop.check();
  if (read.kind === "missing") {
    throw new RunFailure("setup_failed", `could not read ${CONFIG_PATH}`);
  }
  if (read.kind === "invalid") {
    throw new RunFailure("setup_failed", `${CONFIG_PATH} is malformed`);
  }
  return read.config;
}

/**
 * 実行が着手のときに決めた拡張リポジトリを複製に取り込み、その既定のブランチの先頭を、この実行が読むコミットに決める。
 *
 * 準備のときだけ呼ぶ。着手のときにプロダクトが拡張リポジトリを結んでいなければ、取り込まない。
 * 取り込めなければ、準備の失敗にする。
 *
 * @param flow 実行の流れ。
 * @returns 拡張リポジトリとコミット。結んでいなければ null。
 */
export async function pinExtension(
  flow: RunFlow,
): Promise<PinnedExtension | null> {
  const repository = flow.run.extensionRepository;
  if (repository === null) return null;
  const synced = await flow.deps.git.sync(repository);
  flow.stop.check();
  if (!synced.ok) {
    throw new RunFailure(
      "setup_failed",
      `could not sync the extension repository ${repository}: ${synced.detail}`,
    );
  }
  return { repository, sha: synced.sha };
}

/**
 * 準備を終えた実行が、準備のときに決めた拡張リポジトリとコミットを返す。ネットワークには出ない。
 *
 * 再開と修正の実行が使う。
 *
 * @param run 準備を終えた実行。修正の実行は、PR を作った実行から写した値を持つ。
 * @returns 拡張リポジトリとコミット。持たなければ null。
 */
export function pinnedExtension(run: Run): PinnedExtension | null {
  if (run.extensionRepository === null) return null;
  if (run.extensionSha === null) {
    throw new RunFailure(
      "agent_error",
      `the run has the extension repository ${run.extensionRepository} but not the commit it was pinned at`,
    );
  }
  return { repository: run.extensionRepository, sha: run.extensionSha };
}
