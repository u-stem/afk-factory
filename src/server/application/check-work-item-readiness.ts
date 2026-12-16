import type { AddWorkItem } from "@/server/application/add-work-item";
import {
  livePausedRuns,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type {
  AgentOutcome,
  AgentRequest,
  AgentRunner,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { ExtensionStore } from "@/server/application/ports/extension-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ReadinessFormat } from "@/server/application/ports/readiness-format";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  readinessPrompt,
  type ReadinessSubject,
} from "@/server/application/work-item-readiness-prompts";
import {
  mergeExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import { launchChoiceOf } from "@/server/domain/launch-purpose";
import { toSingleLine } from "@/server/domain/untrusted-text";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import type { FieldError } from "@/server/domain/validation";
import { flowOf } from "@/server/domain/work-item";
import {
  factoryReadinessItems,
  READINESS_LIMITS,
  type ReadinessAgentState,
  type ReadinessItem,
  type WorkItemReadiness,
} from "@/server/domain/work-item-readiness";

/** 確かめる作業項目の入力。追加の入力と同じ形である。 */
export type CheckWorkItemReadinessInput = Parameters<AddWorkItem>[0];

/**
 * 登録の前の確かめの結果。
 *
 * - `invalid`: 入力が、追加と同じ決まりに合わない。エージェントは起こしていない
 * - `readiness_in_progress`: ほかの確かめが動いている。確かめは、サーバーで1つずつ流す
 */
type CheckWorkItemReadinessResult =
  | { readonly ok: true; readonly value: WorkItemReadiness }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: "readiness_in_progress" };

export type CheckWorkItemReadiness = (
  input: CheckWorkItemReadinessInput,
  signal: AbortSignal,
) => Promise<CheckWorkItemReadinessResult>;

type Deps = {
  /** 追加と同じ決まりで、入力を確かめる。 */
  readonly assembler: Pick<WorkItemAssembler, "validate">;
  readonly products: Pick<ProductRepository, "findById">;
  /** ログインと、利用の上限の記録を、着手と同じ読み出しで見る。エージェントが上限を知らせたら、実行と同じに記録する。 */
  readonly status: Pick<
    FactoryStatus,
    "login" | "lastRateLimit" | "recordRateLimit"
  >;
  /** 利用の上限で一時停止した実行から、解除の時刻を読む。 */
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  /** 起こすときの設定から、モデルと effort(種類 `readiness`)を選ぶ。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  readonly agent: AgentRunner;
  readonly extensions: Pick<ExtensionStore, "writeBundled">;
  readonly scratch: ScratchSpaces;
  /** 本体の段。プロダクトの拡張とリポジトリの拡張は重ねない。 */
  readonly factoryStage: StageExtensions;
  readonly format: ReadinessFormat;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
  /** 確かめごとの診断の1行を、ログに残す。入力の文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
  /** 場所を消せなかったことを、ログに残す。答えは変えない。 */
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * エージェントの判断の結果と、診断の元になる事実。
 *
 * `trace` は、入力の文もエージェントの文も持たない。ログの1行を作るためだけに使う。
 */
type Judgement = {
  readonly items: readonly ReadinessItem[];
  readonly state: ReadinessAgentState;
  readonly trace: Trace;
};

/** 確かめの終わり方の診断。 */
type Trace = {
  /** 終わり方の名前。エージェントの終わり方(`AgentOutcome` の `kind`)か、起こさなかった理由。 */
  readonly outcome: string;
  /** 使った金額(米ドル)。分からなければ null。 */
  readonly costUsd: number | null;
  /** 失敗の説明。食い違いの一覧か、エージェントの起動の失敗の説明。 */
  readonly detail: string | undefined;
};

// エージェントを起こさなかった、または金額が分からない終わり方の診断。
function trace(outcome: string, detail?: string): Trace {
  return { outcome, costUsd: null, detail };
}

// エージェントが、足りないものを挙げなかったときの答え。使えなかった理由か、判断した(`judged`)かを添える。
function noItems(state: ReadinessAgentState, why: Trace): Judgement {
  return { items: [], state, trace: why };
}

/**
 * 登録の前の確かめのユースケースを作る。
 *
 * 作業項目にする前の入力を、人に質問せずに最後までやり遂げられるかを、足りないものの一覧で答える。何も書かず、項目も作らない。
 * 入力は、追加と同じ決まりで先に確かめる。合わなければ、エージェントを起こさずに理由を返す。
 * 足りないものは、ファクトリーが決められるもの(プロダクトとリポジトリ)を先に、エージェントが挙げるもの(説明の足りない点)を後に並べる。
 * エージェントは、道具も MCP サーバーも渡さず、本体の拡張だけで、新しいセッションとして1回起こす。リポジトリは読ませない。
 * 起こす前に、ログインと利用の上限を、着手と同じ読み出しで見る。自動進行の入切と、PR の確認待ちの上限は見ない。人が頼んだ作業なので。
 * エージェントを使えなかったときも、ファクトリーが決めたものは返す。登録は、答えで止めない。
 * 金額と時間の上限は、実行の上限とは別で、実行の記録にも数えない(`READINESS_LIMITS`)。
 * 初期設定の項目は、書く文に判断することがない(進め方は本体の skill が持つ)ので、エージェントを起こさない。
 * 確かめは、サーバーで1つずつ流す。動いている間の呼び出しは、`readiness_in_progress` で断る。
 *
 * @param deps 入力の検査、プロダクト、ログインと利用の上限、エージェント、拡張の書き込み、使い捨ての場所。
 * @returns 入力と、止める合図を受けて、答えか、断る理由を返す関数。
 *   合図が出たら、エージェントを止める。場所は、どの終わり方でも消す。
 */
export function createCheckWorkItemReadiness(
  deps: Deps,
): CheckWorkItemReadiness {
  // 同時に走るのは1つだけ。判定から立てるまでに await を挟まない。
  let running = false;
  return async (input, signal) => {
    const fields = deps.assembler.validate(input);
    if (!fields.ok) {
      return { ok: false, reason: "invalid", errors: fields.errors };
    }
    if (running) return { ok: false, reason: "readiness_in_progress" };
    running = true;
    const startedAt = deps.clock.now().getTime();
    try {
      const found =
        fields.value.productId === null
          ? undefined
          : deps.products.findById(fields.value.productId);
      const product =
        found === undefined
          ? null
          : {
              name: found.name,
              repositories: found.repositories.map(
                (repository) => repository.fullName,
              ),
            };
      const factoryItems = factoryReadinessItems({
        productRepositories: product?.repositories,
        repository: fields.value.repository,
      });
      const judgement = await judge(deps, { ...fields.value, product }, signal);
      deps.log(
        diagnosis(judgement.trace, deps.clock.now().getTime() - startedAt),
      );
      return {
        ok: true,
        value: {
          items: [...factoryItems, ...judgement.items],
          agent: judgement.state,
        },
      };
    } finally {
      running = false;
    }
  };
}

// エージェントに、説明の足りない点を判断させる。使えない理由があれば、起こさずにその理由を返す。
// 止める合図が出ていたら、時間のかかる読み出しの前と後で、起こさずに返す。頼んだ側は、もう答えを待っていない。
async function judge(
  deps: Deps,
  subject: ReadinessSubject,
  signal: AbortSignal,
): Promise<Judgement> {
  if (flowOf(subject.kind) === "setup")
    return noItems("judged", trace("setup"));
  if (signal.aborted) return noItems("failed", trace("aborted"));
  const refusal = await unavailable(deps);
  if (refusal !== undefined) return noItems(refusal, trace(refusal));
  // ログインの読み出しは、10 秒ほどかかることがある。その間に、頼んだ側が諦めているかもしれない。
  if (signal.aborted) return noItems("failed", trace("aborted"));
  const space = await deps.scratch.open();
  try {
    const merged = mergeExtensions([deps.factoryStage]);
    if (!merged.ok) return noItems("failed", trace("extension_merge_failed"));
    const extensions = await deps.extensions.writeBundled(
      space.dir,
      merged.value,
    );
    // 書いた後に、拡張のファイルが変わっていないかを、起こす前に確かめる。実行と同じである。
    if ((await extensions.findChange()) !== undefined) {
      return noItems("failed", trace("extension_changed"));
    }
    // 実行の外の起動なので、実行が写した設定はない。起こす時点の設定で選ぶ。
    const choice = launchChoiceOf(deps.settings.get(), "readiness");
    const request: AgentRequest = {
      cwd: space.dir,
      prompt: readinessPrompt(subject, () => deps.ids.generate()),
      extensionDir: extensions.dir,
      // 道具を1つも渡さない起動には、MCP サーバーも渡さない。実行の答えを書かせる起動(`AgentSession` の `answer`)と同じである。
      expected: { ...extensions.expected, tools: [], mcpServers: [] },
      model: choice.model,
      effort: choice.effort,
      budgetUsd: READINESS_LIMITS.budgetUsd,
      timeoutMs: READINESS_LIMITS.timeoutMs,
      resumeSessionId: null,
      // 続けない起動なので、セッションの記録は残さない。足していない項目の文を、ログインのフォルダに残さないため。
      persistSession: false,
      // 道具を1つも渡さないので、読むだけの起動の区別は要らない。
      readOnly: false,
      jsonSchema: deps.format.jsonSchema,
      logFile: space.logFile,
      // 登録の前の確かめは、実行ではないので、作業ログに出さない。起動の印を書かない。
      launchLabel: null,
      launchKey: null,
      onInit: () => undefined,
      // 実行ではないので、モデルを呼んだ記録を送る先を持たない。記録を送らせる変数を、1つも渡さない。
      telemetry: null,
      signal,
    };
    return interpret(deps, await deps.agent.run(request));
  } finally {
    await removeQuietly(deps, space);
  }
}

// 場所を消す。消せなくても、判断した答えは変えない。ログにだけ残す。
async function removeQuietly(deps: Deps, space: ScratchSpace): Promise<void> {
  try {
    await space.remove();
  } catch (error) {
    deps.logError(
      "Failed to remove the scratch folder of a readiness check",
      error,
    );
  }
}

// 診断の1行。入口によらない事実だけを書く。入力の文も、プロダクトとリポジトリの名前も、エージェントの文も書かない。
// 失敗の説明は、エージェントの起動の失敗を説明する英語の文だが、端末を操る文字を除き、1行にして、長さを切る。
function diagnosis(why: Trace, durationMs: number): string {
  const cost = why.costUsd === null ? "unknown" : String(why.costUsd);
  // 食い違いは一覧、ほかは説明である。
  const label = why.outcome === "extension_mismatch" ? "mismatches" : "detail";
  const detail =
    why.detail === undefined
      ? ""
      : ` ${label}=${toSingleLine(why.detail, DETAIL_LOG_LENGTH)}`;
  return `Readiness check finished: outcome=${why.outcome} duration=${durationMs}ms costUsd=${cost}${detail}`;
}

// 失敗の説明の、ログに残す長さの上限(コードポイントの数)。
const DETAIL_LOG_LENGTH = 500;

// エージェントを起こしてよいかを、着手と同じ読み出しで見る。人が頼んだ作業なので、自動進行の入切と使用率の上限は見ない。
async function unavailable(
  deps: Deps,
): Promise<"not_logged_in" | "usage_limited" | undefined> {
  const now = deps.clock.now();
  const login = await deps.status.login();
  // 読めないログインは、ログインしていないときと同じに扱う。着手と同じである。
  if (
    login === undefined ||
    !login.loggedIn ||
    (login.expiresAt !== null && login.expiresAt.getTime() <= now.getTime())
  ) {
    return "not_logged_in";
  }
  // 利用の上限は、最後の知らせと、利用の上限で一時停止した実行の両方から見る。起こし直してメモリの知らせが消えても、解除まで控えるため。
  const paused = livePausedRuns(deps);
  const ends = usageLimitEndsMs(deps.status.lastRateLimit(), paused);
  return activeUsageLimitEndMs(ends, now.getTime()) === null
    ? undefined
    : "usage_limited";
}

// エージェントの終わり方を、答えにする。利用の上限の知らせは、実行と同じに記録する。
function interpret(deps: Deps, outcome: AgentOutcome): Judgement {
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
      const texts = deps.format.parse(outcome.structuredOutput);
      // 決まった形でない答えは、やり直さない。
      if (texts === undefined) {
        return noItems("failed", { ...done, outcome: "unreadable_answer" });
      }
      return {
        items: texts.map((text) => ({ kind: "description", text })),
        state: "judged",
        trace: done,
      };
    }
    case "usage_limited":
      return noItems("usage_limited", failedTrace(outcome));
    case "timed_out":
      return noItems("timed_out", failedTrace(outcome));
    case "budget_exceeded":
    case "error":
      return noItems("failed", failedTrace(outcome));
    case "extension_mismatch":
      return noItems("failed", {
        outcome: outcome.kind,
        costUsd: null,
        detail: outcome.mismatches.join("; "),
      });
  }
}

// 失敗で終わったエージェントの診断。失敗の説明を添える。
function failedTrace(
  outcome: Extract<AgentOutcome, { readonly detail: string }>,
): Trace {
  return {
    outcome: outcome.kind,
    costUsd: outcome.totalCostUsd,
    detail: outcome.detail,
  };
}
