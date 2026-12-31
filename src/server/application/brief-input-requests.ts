import {
  type BriefMaterial,
  inputBriefPrompt,
} from "@/server/application/input-brief-prompts";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { InputBriefFormat } from "@/server/application/ports/input-brief-format";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import {
  diagnosis,
  type JudgementFailure,
  judgeWithoutTools,
  type ToollessJudgementDeps,
} from "@/server/application/toolless-judgement";
import {
  BRIEF_LIMITS,
  type InputBrief,
  readBrief,
} from "@/server/domain/input-brief";

type Deps = ToollessJudgementDeps & {
  readonly inputRequests: Pick<
    InputRequestRepository,
    "listUnanswered" | "recordBrief"
  >;
  readonly inputBriefFormat: InputBriefFormat;
  readonly ids: IdGenerator;
  /** 診断の1行を、ログに残す。エージェントの文は渡さない。 */
  readonly log: (message: string) => void;
};

// 判断の名前。ログの文に入る。
const LABEL = "input brief";

// 起こせなかったが、止まりのせいではなく、後で起こせる理由。
const LATER: ReadonlySet<string> = new Set([
  "held",
  "not_logged_in",
  "usage_limited",
] satisfies readonly JudgementFailure[]);

/**
 * 人の答えを待つ止まりのうち、要点のないものに、要点を作る関数を作る。
 *
 * エージェントの最後の文は長く、何を決めればよいかが後ろにある。道具を渡さない別のエージェントに、結論と、決めることに分けさせる。
 * 止まりを書いた後に、見張りが別に動かす。入力待ちの知らせも、次の着手も待たせない。画面は、要点ができるまで、全文を見せる。
 * 1つの止まりに頼むのは、サーバーが動いている間に1回だけである。作れなかった止まりに、費用をかけ続けないためである。
 * 新しい作業の開始を止めている間と、ログインか利用の上限で起こせなかったときは、頼んだことに数えず、次の回に頼む。
 *
 * @param deps 止まりの保存先と、道具を渡さない判断の部品。
 * @returns 1回分の仕事をする関数。止める合図を受ける。合図が出たら、動いているエージェントを止め、次の止まりに進まない。
 */
export function createBriefInputRequests(
  deps: Deps,
): (signal: AbortSignal) => Promise<void> {
  const asked = new Set<string>();

  // 起こせなかったが、次の回には起こせるかもしれないときは "later"。
  async function briefOf(
    material: BriefMaterial,
    signal: AbortSignal,
  ): Promise<InputBrief | "later" | undefined> {
    const startedAt = deps.clock.now().getTime();
    const { result, trace } = await judgeWithoutTools(
      deps,
      {
        label: LABEL,
        purpose: "readiness",
        prompt: () => inputBriefPrompt(material, () => deps.ids.generate()),
        format: deps.inputBriefFormat,
        limits: BRIEF_LIMITS,
      },
      signal,
    );
    if (LATER.has(result.kind)) return "later";
    deps.log(diagnosis(LABEL, trace, deps.clock.now().getTime() - startedAt));
    return result.kind === "judged" ? readBrief(result.answer) : undefined;
  }

  return async (signal) => {
    for (const stop of deps.inputRequests.listUnanswered()) {
      const { id, agentMessage: message } = stop;
      if (stop.brief !== null || message === null || asked.has(id)) continue;
      if (signal.aborted) return;
      const title = deps.workItems.findById(stop.workItemId)?.title ?? "";
      // 起こす前に数える。後で数えると、途中の例外のたびに、次の回でまた費用をかけるためである。
      asked.add(id);
      const brief = await briefOf({ title, message }, signal);
      if (brief === "later") {
        asked.delete(id);
        return;
      }
      if (brief !== undefined) deps.inputRequests.recordBrief(id, brief);
    }
  };
}
