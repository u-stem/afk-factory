import type { CheckBeforePush } from "@/server/application/check-before-push";
import type {
  AgentOutcome,
  AgentRunner,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { ConfigDraftFormat } from "@/server/application/ports/config-draft-format";
import type { ExtensionStore } from "@/server/application/ports/extension-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PrTextFormat } from "@/server/application/ports/pr-text";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type {
  Run,
  RunChanges,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RunControl, RunStop } from "@/server/application/run-control";
import type { RunReadOnly } from "@/server/application/run-read-only";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type {
  DecisionPauseReason,
  FailureKind,
  RunPhase,
} from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";

/** 作業項目を進める流れが使う ports と、`main.ts` が渡す infrastructure の値。 */
export type RunWorkItemDeps = {
  readonly runs: Pick<RunRepository, "findById" | "update">;
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly git: GitWorkspace;
  readonly commands: CommandRunner;
  readonly agent: AgentRunner;
  readonly pullRequests: Pick<
    PullRequestHost,
    "push" | "create" | "findOpen" | "rewriteBody"
  >;
  /** push の前に、push するコミットと、エージェントが書いた PR の文を走査する。 */
  readonly leaks: Pick<LeakScanner, "scan" | "scanText">;
  /** push の直前に、CI の状態を確かめ直す。CI のファイルの変更を止めるかも答える。 */
  readonly checkBeforePush: CheckBeforePush;
  readonly extensions: Pick<ExtensionStore, "write">;
  readonly status: Pick<FactoryStatus, "recordRateLimit">;
  readonly clock: Clock;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  /** 実行の流れを、一時停止と中止で止める。 */
  readonly control: Pick<RunControl, "begin">;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** 段3を、着手のコミットの時点から読む。 */
  readonly readRepositoryStage: (
    git: GitWorkspace,
    fullName: string,
    sha: string,
  ) => Promise<StageExtensions>;
  readonly factoryStage: StageExtensions;
  /** 段1の PR のテンプレート。 */
  readonly factoryPrTemplate: string;
  /** `.afk-factory/config.json` の文面を読む。ないか、壊れているかも答える。 */
  readonly parseRepoConfig: (text: string | undefined) => RepoConfigRead;
  readonly prText: PrTextFormat;
  /** 初期設定の実行の案作り。道具が `Read` だけの、読むだけの実行。 */
  readonly runReadOnly: RunReadOnly;
  /** 初期設定の実行の案作りが、エージェントに渡す形と、返った値を確かめる方法。 */
  readonly draftFormat: ConfigDraftFormat;
};

/** 実行を、その種類の失敗で終わらせる例外。流れの途中から、後始末の1か所へ戻るために使う。 */
export class RunFailure extends Error {
  readonly kind: FailureKind;

  constructor(kind: FailureKind, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

/** エージェントが利用の上限に達したことを知らせる例外。実行を失敗にせず、一時停止にするために使う。 */
export class UsageLimitReached extends Error {
  /** 知らされた解除の時刻。知らされていなければ null。 */
  readonly resetsAt: Date | null;

  constructor(resetsAt: Date | null) {
    super("the usage limit was reached");
    this.resetsAt = resetsAt;
  }
}

/**
 * 人の判断を待つために、実行を一時停止にすることを知らせる例外。失敗にせず、`settle` が一時停止を書く。
 *
 * push の直前の確かめ(`ci_exposure`、`ci_files_changed`)と、初期設定の実行の、設定の案の承認待ち(`draft_approval`)が使う。
 */
export class RunPaused extends Error {
  readonly reason: DecisionPauseReason;
  /** CI のファイルの変更で止めたコミット。`ci_files_changed` のほかでは null。 */
  readonly heldSha: string | null;
  /** 一時停止と同じトランザクションで、実行に書く値。承認待ちが、案、版、知らせを、一時停止と一緒に書くために使う。 */
  readonly changes: RunChanges;

  constructor(
    reason: DecisionPauseReason,
    heldSha: string | null,
    changes: RunChanges = {},
  ) {
    super(`the run was paused for a decision: ${reason}`);
    this.reason = reason;
    this.heldSha = heldSha;
    this.changes = changes;
  }
}

/** 完了したエージェントの起動の結果。 */
type CompletedOutcome = Extract<AgentOutcome, { kind: "completed" }>;

/** 1つの実行の中で、同じセッションを続けてエージェントを起動する。 */
export type AgentSession = {
  /**
   * 許した道具で作業させる。2回目からは、前のセッションを続ける。
   *
   * 完了しなければ、その種類の `RunFailure` を投げる。
   */
  work(prompt: string): Promise<CompletedOutcome>;
  /**
   * 道具を1つも渡さずに、前のセッションを続けて、形の決まった答えを書かせる。
   *
   * ファイルもブランチも変えられないようにするため、道具を渡さない。
   * 完了しなければ、その種類の `RunFailure` を投げる。
   */
  answer(prompt: string, jsonSchema: string): Promise<CompletedOutcome>;
};

/**
 * 1つの実行の金額と動いた時間を数え、実行に書く。
 *
 * 動いた時間には、エージェントの時間と、setup と checks のコマンドの時間を数える。
 */
export type RunUsage = {
  /** 金額の上限の残り(米ドル)。残りがなければ `budget_exceeded` の `RunFailure` を投げる。 */
  budgetLeft(): number;
  /** 時間の上限の残り(ミリ秒)。残りがなければ `time_exceeded` の `RunFailure` を投げる。 */
  timeLeft(): number;
  /** 続けるセッションの ID。まだなければ null。 */
  sessionId(): string | null;
  /** セッションの ID を、受けた時点で実行に書く。起動が終わるのを待たないため。 */
  recordSession(sessionId: string): void;
  /** エージェントの起動1回の分を数える。金額はセッションの合計なので、足さずに置き換える。 */
  addAgent(outcome: {
    readonly totalCostUsd: number | null;
    readonly durationMs: number;
  }): void;
  /**
   * worktree の中でコマンドを1つ流し、かかった時間を数える。
   *
   * コマンドには、時間の上限の残りだけを渡す。流した後に残りがなければ、`time_exceeded` の `RunFailure` を投げる。
   */
  runCommand(command: string): Promise<{ ok: boolean; output: string }>;
  /**
   * 読むだけの実行1回分を数える。初期設定の案作りが使う。
   *
   * 時間と金額は、足す。読むだけの実行は、起動のたびに新しいセッションなので、置き換えない(`addAgent` は、同じセッションの合計を知らされるため置き換える)。
   * 金額が知らされていなければ(エージェントを起こす前に終わった、止まった)、足さない。
   * セッションの ID は、知らされていれば実行に書く。
   */
  addReadOnly(outcome: {
    readonly sessionId: string | null;
    readonly costUsd: number | null;
    readonly activeMs: number;
  }): void;
};

/**
 * PR を作る手順(`publish`)が使う、実行の値。
 *
 * 設定は、PR の本文と人の確認が要る変更の印に使う2つだけを持つ。
 * 初期設定の実行は、承認の前に、設定のファイルを読めない(まだないため)。承認した設定だけを、ここへ置く。
 */
export type PublishContext = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  /** 着手のコミット。 */
  readonly sha: string;
  /** PR の向き先。準備のときに知ったもの。`default_branch` を足す前に準備した実行は null で、PR を作る直前に読む。 */
  readonly defaultBranch: string | null;
  readonly worktree: string;
  readonly config: Pick<RepoConfig, "checks" | "protectedPaths">;
  /** 渡した拡張の記録。 */
  readonly record: MergedExtensions["record"];
  readonly stop: RunStop;
};

/** 実装の実行の、準備で決まった値。手順ごとの関数が受け取る。 */
export type RunContext = PublishContext & {
  readonly item: WorkItem;
  /** 着手のコミットから読んだ設定。 */
  readonly config: RepoConfig;
  readonly usage: RunUsage;
  readonly session: AgentSession;
};

/**
 * 初期設定の実行の、準備で決まった値。
 *
 * 設定のファイルを読まず、`setup` のコマンドも流さない。エージェントのセッションも持たない(案作りは、読むだけの実行が別に動かす)。
 */
export type SetupContext = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  readonly item: WorkItem;
  readonly stop: RunStop;
  /** 流れを始めた時の設定。再開したときは、再開した時の設定。 */
  readonly settings: FactorySettings;
  /**
   * 失敗の後始末が消す worktree。作ったか、引き継いだときだけ持つ。
   *
   * 検証が worktree を作り直すので、作るたびにここへ書く。
   */
  readonly workspace: { current: { worktree: string; sha: string } | null };
  /** 着手のコミット。 */
  readonly sha: string;
  readonly defaultBranch: string | null;
  readonly worktree: string;
  readonly usage: RunUsage;
};

export const MS_PER_MINUTE = 60_000;

// 失敗の詳細とエージェントへの直しの依頼に残す、コマンドの出力の末尾の長さ(文字数)。
const OUTPUT_TAIL_LIMIT = 4000;

/**
 * コマンドの出力の末尾を返す。
 *
 * @param output コマンドの出力。
 * @returns 末尾の、決まった長さまでの文字列。
 */
export function outputTail(output: string): string {
  return output.slice(-OUTPUT_TAIL_LIMIT);
}

/**
 * 実行の段階を書く。
 *
 * @param context 実行と、その保存先。
 * @param phase 新しい段階。
 */
export function setPhase(
  context: Pick<RunContext, "deps" | "run">,
  phase: RunPhase,
): void {
  context.deps.runs.update(context.run.id, { phase });
}
