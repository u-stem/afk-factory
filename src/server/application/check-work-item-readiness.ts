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
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ReadinessFormat } from "@/server/application/ports/readiness-format";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { ScratchSpaces } from "@/server/application/ports/scratch-spaces";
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
  readonly clock: Clock;
  readonly agent: AgentRunner;
  readonly extensions: Pick<ExtensionStore, "writeBundled">;
  readonly scratch: ScratchSpaces;
  /** 本体の段。プロダクトの拡張とリポジトリの拡張は重ねない。 */
  readonly factoryStage: StageExtensions;
  readonly format: ReadinessFormat;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
};

/** エージェントの判断の結果。 */
type Judgement = {
  readonly items: readonly ReadinessItem[];
  readonly state: ReadinessAgentState;
};

// エージェントが、足りないものを挙げなかったときの答え。使えなかった理由か、判断した(`judged`)かを添える。
function noItems(state: ReadinessAgentState): Judgement {
  return { items: [], state };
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
async function judge(
  deps: Deps,
  subject: ReadinessSubject,
  signal: AbortSignal,
): Promise<Judgement> {
  if (flowOf(subject.kind) === "setup") return noItems("judged");
  const refusal = await unavailable(deps);
  if (refusal !== undefined) return noItems(refusal);
  const space = await deps.scratch.open();
  try {
    const merged = mergeExtensions([deps.factoryStage]);
    if (!merged.ok) return noItems("failed");
    const extensions = await deps.extensions.writeBundled(
      space.dir,
      merged.value,
    );
    // 書いた後に、拡張のファイルが変わっていないかを、起こす前に確かめる。実行と同じである。
    if ((await extensions.findChange()) !== undefined) {
      return noItems("failed");
    }
    const request: AgentRequest = {
      cwd: space.dir,
      prompt: readinessPrompt(subject, () => deps.ids.generate()),
      extensionDir: extensions.dir,
      // 道具を1つも渡さない起動には、MCP サーバーも渡さない。実行の答えを書かせる起動(`createAgentSession` の `answer`)と同じである。
      expected: { ...extensions.expected, tools: [], mcpServers: [] },
      budgetUsd: READINESS_LIMITS.budgetUsd,
      timeoutMs: READINESS_LIMITS.timeoutMs,
      resumeSessionId: null,
      jsonSchema: deps.format.jsonSchema,
      logFile: space.logFile,
      onInit: () => undefined,
      signal,
    };
    return interpret(deps, await deps.agent.run(request));
  } finally {
    await space.remove();
  }
}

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
      const texts = deps.format.parse(outcome.structuredOutput);
      // 決まった形でない答えは、やり直さない。
      if (texts === undefined) return noItems("failed");
      return {
        items: texts.map((text) => ({ kind: "description", text })),
        state: "judged",
      };
    }
    case "usage_limited":
      return noItems("usage_limited");
    case "timed_out":
      return noItems("timed_out");
    case "budget_exceeded":
    case "error":
    case "extension_mismatch":
      return noItems("failed");
  }
}
