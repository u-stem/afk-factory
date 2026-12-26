import type { AddWorkItem } from "@/server/application/add-work-item";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ReadinessFormat } from "@/server/application/ports/readiness-format";
import {
  diagnosis,
  type JudgementTrace,
  judgeWithoutTools,
  type ToollessJudgementDeps,
  type ToollessJudgementSpec,
  untracedOutcome,
} from "@/server/application/toolless-judgement";
import type { WorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  readinessPrompt,
  type ReadinessSubject,
} from "@/server/application/work-item-readiness-prompts";
import type { FieldError } from "@/server/domain/validation";
import { flowOf } from "@/server/domain/work-item";
import {
  factoryReadinessItems,
  READINESS_LIMITS,
  type ReadinessAgentState,
  type ReadinessItem,
  type WorkItemReadiness,
} from "@/server/domain/work-item-readiness";

/** 確かめる作業項目の入力。追加の入力に、付けようとしている画像の枚数(`imageCount`)を足した形である。省くと0枚。 */
export type CheckWorkItemReadinessInput = Parameters<AddWorkItem>[0] & {
  readonly imageCount?: number | undefined;
};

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
  timeLimitMs?: number,
) => Promise<CheckWorkItemReadinessResult>;

/** モデルと effort は、起動の目的 `readiness` で選ぶ。 */
type Deps = ToollessJudgementDeps & {
  /** 追加と同じ決まりで、入力を確かめる。 */
  readonly assembler: Pick<WorkItemAssembler, "validate">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly format: ReadinessFormat;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
  /** 確かめごとの診断の1行を、ログに残す。入力の文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
};

/**
 * エージェントの判断の結果と、診断の元になる事実。
 *
 * `trace` は、入力の文もエージェントの文も持たない。ログの1行を作るためだけに使う。
 */
type Judgement = {
  readonly items: readonly ReadinessItem[];
  readonly state: ReadinessAgentState;
  readonly trace: JudgementTrace;
};

// 確かめの名前。ログの文に入る。
const LABEL = "readiness check";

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
 * @returns 入力と、止める合図と、確かめ全体の時間の限り(ミリ秒)を受けて、答えか、断る理由を返す関数。
 *   時間の限りは、呼び出しの始まりから数える。起こす前にかかった時間を引いた残りを、エージェントが使える時間にし、
 *   `READINESS_LIMITS.timeoutMs` より長くはしない。残りが足りなければ、起こさずに `timed_out` で答える。
 *   省くと、エージェントが使える時間は、起こしてから `READINESS_LIMITS.timeoutMs` である。
 *   合図が出たら、エージェントを止める。場所は、どの終わり方でも消す。
 */
export function createCheckWorkItemReadiness(
  deps: Deps,
): CheckWorkItemReadiness {
  // 同時に走るのは1つだけ。判定から立てるまでに await を挟まない。
  let running = false;
  return async (input, signal, timeLimitMs) => {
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
      const judgement = await judge(
        deps,
        { ...fields.value, product, imageCount: input.imageCount ?? 0 },
        {
          ...READINESS_LIMITS,
          ...(timeLimitMs === undefined
            ? {}
            : { deadlineMs: startedAt + timeLimitMs }),
        },
        signal,
      );
      deps.log(
        diagnosis(
          LABEL,
          judgement.trace,
          deps.clock.now().getTime() - startedAt,
        ),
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

// エージェントに、説明の足りない点を判断させる。初期設定の項目は、起こさずに返す。
async function judge(
  deps: Deps,
  subject: ReadinessSubject,
  limits: ToollessJudgementSpec<readonly string[]>["limits"],
  signal: AbortSignal,
): Promise<Judgement> {
  if (flowOf(subject.kind) === "setup") {
    return { items: [], state: "judged", trace: untracedOutcome("setup") };
  }
  const spec: ToollessJudgementSpec<readonly string[]> = {
    label: LABEL,
    purpose: "readiness",
    prompt: () => readinessPrompt(subject, () => deps.ids.generate()),
    format: deps.format,
    limits,
  };
  const { result, trace } = await judgeWithoutTools(deps, spec, signal);
  if (result.kind !== "judged") {
    return { items: [], state: result.kind, trace };
  }
  return {
    items: result.answer.map((text) => ({ kind: "description", text })),
    state: "judged",
    trace,
  };
}
