import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { readConfigText } from "@/server/application/read-config-text";
import type { FailedCheckLog } from "@/server/application/review-ci";
import type { RunStop } from "@/server/application/run-control";
import {
  type ConflictResolutionContext,
  type FailedPreparation,
  type PinnedExtension,
  type ReviewContext,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { RunKind } from "@/server/domain/run-kind";
import type { RunPlace } from "@/server/domain/run-place";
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
  /** 実行の種類。流れを始めるときに1回だけ読む(`readRunKind`)。 */
  readonly runKind: RunKind;
  readonly item: WorkItem;
  readonly stop: RunStop;
  /** 流れを始めた時の設定。再開したときは、再開した時の設定。 */
  readonly settings: FactorySettings;
  readonly workspace: { current: Workspace };
  /** コマンドと主のセッションを動かす場所。Mac で始まり、設定が Docker を使うなら、VM に替わる(`openPlace`)。 */
  readonly place: { current: RunPlace };
  /**
   * エージェントが最後に書いた文。`work` の起動が完了したときだけ書く(`answer` の文は書かない)。
   * 入力待ちの止まりに残し、PR の文を書く段が上限に達したときの本文にも使う(`RunContext.lastMessage`)。一度も完了していなければ null。時間切れと金額切れの起動は、文を持たない。
   */
  readonly lastMessage: { current: string | null };
};

/** 準備で決まり、セッションを開くのに使う値。 */
export type PreparedRun = {
  /**
   * 設定などを読むコミット。PR を作る実行は着手のコミット、修正の実行は PR の基点(`pullRequestBase`)。
   *
   * PR ぜんたいの変更を数える起点は、`changesBaseOf` で決める。既定のブランチを取り込んだ実行では、取り込んだ先頭になる。
   */
  readonly configSha: string;
  /** この実行が足したコミットの範囲の起点。 */
  readonly base: string;
  /** `default_branch` を足す前に準備した実行を再開したときは null。 */
  readonly defaultBranch: string | null;
  readonly worktree: string;
  /** `configSha` のコミットから読んだ設定。初期設定のタスクは、まだないので null。 */
  readonly config: RepoConfig | null;
  /** プロダクトの拡張リポジトリと、準備のときに決めたコミット。結んでいなければ null。 */
  readonly extension: PinnedExtension | null;
  /** 衝突の解消のために、ファクトリーが自動でマージしたコミットを足場にするときの、マージの材料。ほかは null。 */
  readonly resolution: ConflictResolutionContext | null;
  /** レビューの実行の、準備で決まった値。レビューのタスクの実行だけが持つ。ほかは null。 */
  readonly review: ReviewContext | null;
  /** 既定のブランチを取り込む前に読んだ、落ちた CI のログ(`RunContext.ciLogs`)。 */
  readonly ciLogs?: readonly FailedCheckLog[] | undefined;
  /** 準備で、通らなかったコマンド(`RunContext.failedPreparation`)。 */
  readonly failedPreparation?: readonly FailedPreparation[] | undefined;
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
 * コミットから、設定のファイルの文面を読む(`readConfigText`)。読み出しが失敗したら、準備の失敗にする。
 *
 * 複製の中身が ID と合わないときも、失敗する。ファイルがないことと取り違えると、囲いを求めない設定と同じになるため。
 *
 * @param flow 実行の流れ。
 * @param sha 設定を読むコミット。
 * @returns 文面。ファイルがなければ undefined。
 */
export async function readFlowConfigText(
  flow: RunFlow,
  sha: string,
): Promise<string | undefined> {
  try {
    const text = await readConfigText(flow.deps.git, flow.run.repository, sha);
    flow.stop.check();
    return text;
  } catch (error) {
    flow.stop.check();
    if (error instanceof RunFailure) throw error;
    throw new RunFailure(
      "setup_failed",
      `could not read ${CONFIG_PATH}: ${String(error)}`,
      { cause: error },
    );
  }
}

/**
 * コミットから、設定のファイルを読む。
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
  const read = flow.deps.parseRepoConfig(await readFlowConfigText(flow, sha));
  if (read.kind === "missing") {
    throw new RunFailure("setup_failed", `could not read ${CONFIG_PATH}`);
  }
  if (read.kind === "invalid") {
    throw new RunFailure("setup_failed", `${CONFIG_PATH} is malformed`);
  }
  return read.config;
}

/**
 * 実行が、着手のときに決めた拡張リポジトリとコミットを返す。ネットワークには出ない。
 *
 * 準備と、再開と、修正の実行が使う。
 *
 * @param run 実行。修正の実行は、PR を作った実行から写した値を持つ。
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
