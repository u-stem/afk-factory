import { agentUnavailable } from "@/server/application/agent-availability";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { InFlightWork } from "@/server/application/in-flight-work";
import type {
  AgentOutcome,
  AgentRequest,
  AgentRunner,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { CodexLogin } from "@/server/application/ports/codex-login";
import type { ExtensionStore } from "@/server/application/ports/extension-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { isCodexModel } from "@/server/domain/codex-model";
import {
  mergeExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  launchChoiceOf,
  type LaunchPurpose,
} from "@/server/domain/launch-purpose";
import { ON_MAC } from "@/server/domain/run-place";
import { toSingleLine } from "@/server/domain/untrusted-text";

/** 道具を渡さない判断の起動が使う、保存先とポート。 */
export type ToollessJudgementDeps = {
  /** ログインと、利用の上限の記録を、着手と同じ読み出しで見る。エージェントが上限を知らせたら、実行と同じに記録する。 */
  readonly status: Pick<
    FactoryStatus,
    "login" | "lastRateLimit" | "recordRateLimit"
  >;
  /** 利用の上限で一時停止した実行から、解除の時刻を読む。 */
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  /** 選んだモデルが codex のものなら、見る。 */
  readonly codexLogin: Pick<CodexLogin, "check">;
  /** 起こすときの設定から、モデルと effort を選ぶ。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  /** 新しい作業の開始を止めているか。止めている間は、エージェントを起こさない(`judgeWithoutTools`)。 */
  readonly hold: Pick<FactoryHold, "active">;
  /** 判断が動いている間を数える。更新の前の確かめが、エージェントを起こす前の待ちも、動いているとみなすため。 */
  readonly inFlight: Pick<InFlightWork, "begin">;
  readonly agent: AgentRunner;
  readonly extensions: Pick<ExtensionStore, "writeBundled">;
  readonly scratch: ScratchSpaces;
  /** 本体の段。プロダクトの拡張とリポジトリの拡張は重ねない。 */
  readonly factoryStage: StageExtensions;
  /** 場所を消せなかったことを、ログに残す。答えは変えない。 */
  readonly logError: (message: string, error: unknown) => void;
};

/** エージェントの答えの形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
type JudgementFormat<Answer> = {
  /** エージェントに渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントの結果の、形に沿った値を読む。
   *
   * @param value `AgentOutcome` の `structuredOutput`。中身は検証していない。
   * @returns 読んだ答え。形が合わなければ undefined。
   */
  parse(value: unknown): Answer | undefined;
};

/** 1回の判断の頼み方。 */
export type ToollessJudgementSpec<Answer> = {
  /**
   * ログの文に使う、判断の名前。英語の小文字で、冠詞を付けて読める名詞にする(例: `readiness check`)。
   *
   * 場所を消せなかったログと、診断の1行の頭に入る。
   */
  readonly label: string;
  /** モデルを選ぶ、起動の目的。 */
  readonly purpose: LaunchPurpose;
  /** 頼む文を作る。起こすと決まってから、1回だけ呼ぶ。 */
  readonly prompt: () => string;
  /**
   * 起こす前に、1回だけ呼ぶ。偽を返すと、起こさずに `failed` を返す(診断の名前は `not_started`)。
   *
   * 呼ぶのは、ログインと利用の上限を見て、使えると分かった後で、使い捨ての場所を作る前である。
   * 使えない理由で断った判断には呼ばない。呼ぶ側が、起こすと決めた印を書くために使う。
   * 呼んだ後の失敗(場所、拡張、エージェントの失敗)は、印を書いた後の失敗になる。
   * 省くと、呼ばない。
   */
  readonly beforeLaunch?: () => boolean;
  readonly format: JudgementFormat<Answer>;
  /** 1回の判断が使える金額と時間。実行の上限とは別である。 */
  readonly limits: {
    /** 金額(米ドル)。 */
    readonly budgetUsd: number;
    /**
     * 時間(ミリ秒)。
     *
     * 使い捨てのフォルダの掃除が、動いている判断のフォルダを消さないよう、
     * `timeoutMs * JUDGEMENT_SCRATCH_STALE_MARGIN` は `JUDGEMENT_SCRATCH_STALE_MS` を超えてはならない。
     */
    readonly timeoutMs: number;
    /**
     * 判断を終えていたい時刻(UTC のミリ秒)。
     *
     * 起こす直前に、ここまでの残りと `timeoutMs` の短いほうを、エージェントが使える時間にする。
     * 残りが `MIN_LAUNCH_MS` に満たなければ、起こさずに `timed_out` を返す(診断の名前は `no_time_left`)。
     * 省くと、`timeoutMs` をそのまま使う。
     */
    readonly deadlineMs?: number;
  };
};

// 期限のある判断で、エージェントを起こすのに要る残り時間(ミリ秒)。これより短いと、答えを受け取る前に止めることになり、費用だけがかかる。
const MIN_LAUNCH_MS = 5_000;

/**
 * エージェントの判断を使えなかった理由。
 *
 * `held` は、新しい作業の開始を止めていて、起こさなかったこと。一時的なので、`failed` とは分ける。
 */
export type JudgementFailure =
  "not_logged_in" | "usage_limited" | "timed_out" | "failed" | "held";

// 頼んだ文のせいではなく、時間がたてば起こせる理由。
const PASSING_FAILURES: ReadonlySet<string> = new Set([
  "held",
  "not_logged_in",
  "usage_limited",
] satisfies readonly JudgementFailure[]);

/**
 * 起こせなかったが、次の回には起こせるかもしれない終わり方か。見張りが、同じものに頼み直してよいかを決めるのに使う。
 *
 * @param kind 判断の結果の種類。
 */
export function waitsForNextRound(kind: "judged" | JudgementFailure): boolean {
  return PASSING_FAILURES.has(kind);
}

/** 判断の結果。答えを得たか、得られなかった理由か。 */
type JudgementResult<Answer> =
  | { readonly kind: "judged"; readonly answer: Answer }
  | { readonly kind: JudgementFailure };

/** 判断の終わり方の診断。入力の文もエージェントの文も持たない。ログの1行を作るためだけに使う。 */
export type JudgementTrace = {
  /** 終わり方の名前。エージェントの終わり方(`AgentOutcome` の `kind`)か、起こさなかった理由。 */
  readonly outcome: string;
  /** 使った金額(米ドル)。分からなければ null。 */
  readonly costUsd: number | null;
  /** 失敗の説明。食い違いの一覧か、エージェントの起動の失敗の説明。 */
  readonly detail: string | undefined;
};

/** 判断の結果と、診断の元になる事実。 */
export type ToollessJudgement<Answer> = {
  readonly result: JudgementResult<Answer>;
  readonly trace: JudgementTrace;
};

/**
 * エージェントを起こさなかった、または金額が分からない終わり方の診断を作る。
 *
 * @param outcome 起こさなかった理由の名前。
 * @param detail 失敗の説明。
 * @returns 金額を持たない診断。
 */
export function untracedOutcome(
  outcome: string,
  detail?: string,
): JudgementTrace {
  return { outcome, costUsd: null, detail };
}

/**
 * 診断の1行を作る。入口によらない事実だけを書く。
 *
 * 入力の文も、プロダクトとリポジトリの名前も、エージェントの文も書かない。
 * 失敗の説明は、時間切れと利用の上限を説明する英語の文だが、端末を操る文字を除き、1行にして、長さを切る。
 * エージェントの失敗(`error`)と金額の上限(`budget_exceeded`)の説明は、エージェントの最後の文を含みうるので、診断に載せない。
 *
 * @param label 判断の名前(`ToollessJudgementSpec` の `label`)。
 * @param trace 診断の元になる事実。
 * @param durationMs かかった時間(ミリ秒)。
 */
export function diagnosis(
  label: string,
  trace: JudgementTrace,
  durationMs: number,
): string {
  const cost = trace.costUsd === null ? "unknown" : String(trace.costUsd);
  // 食い違いは一覧、ほかは説明である。
  const name = trace.outcome === "extension_mismatch" ? "mismatches" : "detail";
  const detail =
    trace.detail === undefined
      ? ""
      : ` ${name}=${toSingleLine(trace.detail, DETAIL_LOG_LENGTH)}`;
  const head = label.charAt(0).toUpperCase() + label.slice(1);
  return `${head} finished: outcome=${trace.outcome} duration=${durationMs}ms costUsd=${cost}${detail}`;
}

// 失敗の説明の、ログに残す長さの上限(コードポイントの数)。
const DETAIL_LOG_LENGTH = 500;

/**
 * 道具を1つも渡さないエージェントを、使い捨ての場所で1回起こし、答えを読む。
 *
 * 起こす前に、ログイン(選んだモデルが codex のものなら、codex のログインも)と利用の上限を、着手と同じ読み出しで見る。自動進行の入切と、PR の確認待ちの上限は見ない。人が頼んだ作業なので。
 * 使えない理由があれば、起こさずにその理由を返す。
 * 新しい作業の開始を止めている間(`hold`)は、人が頼んだ判断も起こさず、`held` を返す。診断の名前も `held`。
 * 止める頼みは、ログインを読む間と、場所と拡張を用意する間にも来うる。起こす前に、その後ろの最後の await を過ぎてから、もう一度確かめる。
 * 動いている判断は、止めない。
 * 判断の始まりから終わりまでは、動いているものとして数える(`inFlight`)。子のプロセスを持たない待ちの間も、更新の前の確かめが見落とさないため。
 * 期限(`limits.deadlineMs`)を渡すと、起こす前にかかった時間を、エージェントが使える時間から引く。
 * 使えると分かったら、起こす前に `beforeLaunch` を呼ぶ。偽が返れば、起こさずに返す。
 * 呼んだ後に止める頼みが来て起こさなかったときは、`beforeLaunch` が書いた印を、呼ぶ側が消す。結果が `held` なら、印を消す。
 * 止める合図が出ていたら、時間のかかる読み出しの前と後で、起こさずに返す。頼んだ側は、もう答えを待っていない。
 * 新しいセッションとして起こし、記録は残さない。実行ではないので、作業ログにも実行の記録にも数えない。
 * 場所は、起動のたびに別に作り、どの終わり方でも消す。同じ判断を同時に走らせるかどうかは、呼ぶ側が決める。
 *
 * @param deps 保存先とポート。
 * @param spec 頼む文、答えの形、上限、ログの名前。
 * @param signal 止める合図。出たら、エージェントを止める。
 * @returns 答えか、答えを得られなかった理由と、診断の元になる事実。
 */
export async function judgeWithoutTools<Answer>(
  deps: ToollessJudgementDeps,
  spec: ToollessJudgementSpec<Answer>,
  signal: AbortSignal,
): Promise<ToollessJudgement<Answer>> {
  const end = deps.inFlight.begin();
  try {
    return await judge(deps, spec, signal);
  } finally {
    end();
  }
}

/**
 * 判断を起こせない理由を、選んだモデルの CLI のログインと、利用の上限から決める。
 *
 * 材料を読むのに手間がかかる判断は、読む前にも呼ぶ。断られると分かっている回に、GitHub の問い合わせを使わないため。
 *
 * @param deps ログイン、設定、利用の上限の知らせなど。
 * @param purpose 判断の目的。モデルを選ぶ設定が決まる。
 * @returns 起こせない理由と、診断の元になる事実。起こせれば undefined。
 */
export async function judgementRefusal(
  deps: Pick<
    ToollessJudgementDeps,
    "status" | "runs" | "workItems" | "clock" | "settings" | "codexLogin"
  >,
  purpose: LaunchPurpose,
): Promise<
  | {
      readonly kind: Extract<
        JudgementFailure,
        "not_logged_in" | "usage_limited"
      >;
      readonly trace: JudgementTrace;
    }
  | undefined
> {
  const usesCodex = isCodexModel(
    launchChoiceOf(deps.settings.get(), purpose).model,
  );
  const unavailable = await agentUnavailable(deps, usesCodex);
  if (unavailable !== undefined) {
    const { reason } = unavailable;
    return { kind: reason, trace: untracedOutcome(reason) };
  }
  if (usesCodex && (await deps.codexLogin.check()) !== "logged_in") {
    return {
      kind: "not_logged_in",
      trace: untracedOutcome("codex_not_logged_in"),
    };
  }
  return undefined;
}

async function judge<Answer>(
  deps: ToollessJudgementDeps,
  spec: ToollessJudgementSpec<Answer>,
  signal: AbortSignal,
): Promise<ToollessJudgement<Answer>> {
  if (signal.aborted) return notJudged("failed", untracedOutcome("aborted"));
  if (deps.hold.active()) {
    return notJudged("held", untracedOutcome("held"));
  }
  const refusal = await judgementRefusal(deps, spec.purpose);
  if (refusal !== undefined) return notJudged(refusal.kind, refusal.trace);
  // ログインの読み出しは、10秒ほどかかることがある。その間に、頼んだ側が諦めているかもしれない。
  if (signal.aborted) return notJudged("failed", untracedOutcome("aborted"));
  // ログインを読む間に、止める頼みが来たかもしれない。起こす前の印を書く前に、もう一度確かめる。
  if (deps.hold.active()) {
    return notJudged("held", untracedOutcome("held"));
  }
  if (spec.beforeLaunch?.() === false) {
    return notJudged("failed", untracedOutcome("not_started"));
  }
  const space = await deps.scratch.open();
  try {
    const merged = mergeExtensions([deps.factoryStage]);
    if (!merged.ok) {
      return notJudged("failed", untracedOutcome("extension_merge_failed"));
    }
    const extensions = await deps.extensions.writeBundled(
      space.dir,
      merged.value,
    );
    // 書いた後に、拡張のファイルが変わっていないかを、起こす前に確かめる。実行と同じである。
    if ((await extensions.findChange()) !== undefined) {
      return notJudged("failed", untracedOutcome("extension_changed"));
    }
    // 用意の間(場所、拡張の書き出しと確かめ)にも、止める頼みが来うる。ここから起こすまでは、await を挟まない。
    if (deps.hold.active()) {
      return notJudged("held", untracedOutcome("held"));
    }
    // 期限までの残りは、起こす前の最後の await を過ぎてから数える。ログインの読み出しと用意にかかった時間を引くため。
    const { deadlineMs } = spec.limits;
    const timeoutMs =
      deadlineMs === undefined
        ? spec.limits.timeoutMs
        : Math.min(
            spec.limits.timeoutMs,
            deadlineMs - deps.clock.now().getTime(),
          );
    if (deadlineMs !== undefined && timeoutMs < MIN_LAUNCH_MS) {
      return notJudged("timed_out", untracedOutcome("no_time_left"));
    }
    // 実行の外の起動なので、実行が写した設定はない。起こす時点の設定で選ぶ。
    const choice = launchChoiceOf(deps.settings.get(), spec.purpose);
    const request: AgentRequest = {
      cwd: space.dir,
      place: ON_MAC,
      prompt: spec.prompt(),
      extensionDir: extensions.dir,
      audience: "read",
      // 道具を1つも渡さない起動には、MCP サーバーも渡さない。実行の答えを書かせる起動(`AgentSession` の `answer`)と同じである。
      expected: { ...extensions.expected, tools: [], mcpServers: [] },
      model: choice.model,
      effort: choice.effort,
      budgetUsd: spec.limits.budgetUsd,
      timeoutMs,
      resumeSessionId: null,
      // 続けない起動なので、セッションの記録は残さない。判断に渡した文を、ログインのフォルダに残さないため。
      persistSession: false,
      // 道具を1つも渡さないので、読むだけの起動の区別は要らない。
      readOnly: false,
      jsonSchema: spec.format.jsonSchema,
      logFile: space.logFile,
      // 実行ではないので、作業ログに出さない。起動の印を書かない。
      launchLabel: null,
      launchKey: null,
      onInit: () => undefined,
      // 実行ではないので、モデルを呼んだ記録を送る先を持たない。記録を送らせる変数を、1つも渡さない。
      telemetry: null,
      signal,
    };
    return interpret(deps, spec, await deps.agent.run(request));
  } finally {
    await removeQuietly(deps, spec, space);
  }
}

// 答えを得られなかった結果。
function notJudged<Answer>(
  kind: JudgementFailure,
  trace: JudgementTrace,
): ToollessJudgement<Answer> {
  return { result: { kind }, trace };
}

// 場所を消す。消せなくても、判断した答えは変えない。ログにだけ残す。
async function removeQuietly(
  deps: ToollessJudgementDeps,
  spec: { readonly label: string },
  space: ScratchSpace,
): Promise<void> {
  try {
    await space.remove();
  } catch (error) {
    deps.logError(
      `Failed to remove the scratch folder of a ${spec.label}`,
      error,
    );
  }
}

// エージェントの終わり方を、結果にする。利用の上限の知らせは、実行と同じに記録する。
function interpret<Answer>(
  deps: ToollessJudgementDeps,
  spec: ToollessJudgementSpec<Answer>,
  outcome: AgentOutcome,
): ToollessJudgement<Answer> {
  if (outcome.kind !== "extension_mismatch" && outcome.rateLimit !== null) {
    deps.status.recordRateLimit(outcome.rateLimit);
  }
  switch (outcome.kind) {
    case "completed": {
      const done = {
        outcome: "completed",
        costUsd: outcome.totalCostUsd,
        detail: undefined,
      };
      const answer = spec.format.parse(outcome.structuredOutput);
      // 決まった形でない答えは、やり直さない。
      if (answer === undefined) {
        return notJudged("failed", { ...done, outcome: "unreadable_answer" });
      }
      return { result: { kind: "judged", answer }, trace: done };
    }
    case "usage_limited":
      return notJudged("usage_limited", failedTrace(outcome));
    case "timed_out":
      return notJudged("timed_out", failedTrace(outcome));
    case "budget_exceeded":
    case "error":
    case "sandbox_failed":
      return notJudged("failed", failedTrace(outcome));
    case "extension_mismatch":
      return notJudged("failed", {
        outcome: outcome.kind,
        costUsd: null,
        detail: outcome.mismatches.join("; "),
      });
  }
}

// 失敗で終わったエージェントの診断。失敗の説明を添える。
// `error` と `budget_exceeded` の説明は、エージェントが最後に書いた文を含むことがある。
// 道具を渡さない判断は、人が書いた文を読むので、ログには、終わり方の名前だけを出し、その説明は出さない。
// 時間切れと利用の上限の説明は、ファクトリーが書く文なので、添える。
function failedTrace(
  outcome: Extract<AgentOutcome, { readonly detail: string }>,
): JudgementTrace {
  const agentText =
    outcome.kind === "error" || outcome.kind === "budget_exceeded";
  return {
    outcome: outcome.kind,
    costUsd: outcome.totalCostUsd,
    detail: agentText ? undefined : outcome.detail,
  };
}
