import type {
  AgentOutcome,
  AgentRunner,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { ExtensionStore } from "@/server/application/ports/extension-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PrTextFormat } from "@/server/application/ports/pr-text";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import type { FailureKind, RunPhase } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";

/** 作業項目を進める流れが使う ports と、`main.ts` が渡す infrastructure の値。 */
export type RunWorkItemDeps = {
  readonly runs: Pick<RunRepository, "findById" | "update">;
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly git: GitWorkspace;
  readonly commands: CommandRunner;
  readonly agent: AgentRunner;
  readonly pullRequests: Pick<PullRequestHost, "push" | "create">;
  readonly extensions: ExtensionStore;
  readonly status: Pick<FactoryStatus, "recordRateLimit">;
  readonly clock: Clock;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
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
  /** `.afk-factory/config.json` の文面を読む。ないか読めなければ undefined を返す。 */
  readonly parseRepoConfig: (
    text: string | undefined,
  ) => RepoConfig | undefined;
  readonly prText: PrTextFormat;
};

/** 実行を、その種類の失敗で終わらせる例外。流れの途中から、後始末の1か所へ戻るために使う。 */
export class RunFailure extends Error {
  readonly kind: FailureKind;

  constructor(kind: FailureKind, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

/** 完了したエージェントの起動の結果。 */
type CompletedOutcome = Extract<AgentOutcome, { kind: "completed" }>;

/** 1つの実行の中で、同じセッションを続けてエージェントを起動する。 */
export type AgentSession = {
  /**
   * エージェントを1回起動する。2回目からは、前のセッションを続ける。
   *
   * 完了しなければ、その種類の `RunFailure` を投げる。
   */
  run(prompt: string, jsonSchema: string | null): Promise<CompletedOutcome>;
};

/** 1つの実行の、準備で決まった値。手順ごとの関数が受け取る。 */
export type RunContext = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  readonly item: WorkItem;
  /** 着手のコミット。 */
  readonly sha: string;
  readonly defaultBranch: string;
  readonly worktree: string;
  readonly config: RepoConfig;
  /** setup と checks のコマンドを、1つ諦めるまでのミリ秒。 */
  readonly commandTimeoutMs: number;
  /** 渡した拡張の記録。 */
  readonly record: MergedExtensions["record"];
  readonly session: AgentSession;
};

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
