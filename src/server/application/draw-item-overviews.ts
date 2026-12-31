import { itemOverviewPrompt } from "@/server/application/item-overview-prompts";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ItemOverviewFormat } from "@/server/application/ports/item-overview-format";
import type {
  DescribedItem,
  ItemOverviewRepository,
} from "@/server/application/ports/item-overview-repository";
import {
  diagnosis,
  judgeWithoutTools,
  type ToollessJudgementDeps,
  waitsForNextRound,
} from "@/server/application/toolless-judgement";
import {
  ITEM_OVERVIEW_LIMITS,
  readItemOverview,
  wantsItemOverview,
} from "@/server/domain/item-overview";
import type { Overview } from "@/server/domain/overview";

type Deps = ToollessJudgementDeps & {
  readonly itemOverviews: Pick<
    ItemOverviewRepository,
    "listUndrawn" | "record"
  >;
  readonly itemOverviewFormat: ItemOverviewFormat;
  readonly ids: IdGenerator;
  /** 診断の1行を、ログに残す。タスクの文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
};

// 判断の名前。ログの文に入る。
const LABEL = "work item overview";

/**
 * 終わっていないタスクのうち、説明が長く、今の文の図解がないものに、図解を作る関数を作る。
 *
 * 長い説明は、作業するエージェントへの指示が多く、何のための作業かが埋もれる。道具を渡さない別のエージェントに、人が読む図にさせる。
 * 見張りが別に動かすので、タスクの登録も着手も待たせない。画面は、図解ができるまで、全文を見せる。作業するエージェントには、図解を渡さない。
 * 同じ文に頼むのは、サーバーが動いている間に1回だけである。作れなかった文に、費用をかけ続けないためである。
 * 新しい作業の開始を止めている間と、ログインか利用の上限で起こせなかったときは、頼んだことに数えず、次の回に頼む。
 *
 * @param deps 図解の保存先と、道具を渡さない判断の部品。
 * @returns 1回分の仕事をする関数。止める合図を受ける。合図が出たら、動いているエージェントを止め、次のタスクに進まない。
 */
export function createDrawItemOverviews(
  deps: Deps,
): (signal: AbortSignal) => Promise<void> {
  // 頼んだ文。タスクの ID ごとに、最後に頼んだものだけを持つ。
  const asked = new Map<string, DescribedItem>();
  const wasAsked = ({ id, title, description }: DescribedItem) =>
    asked.get(id)?.title === title &&
    asked.get(id)?.description === description;

  // 起こせなかったが、次の回には起こせるかもしれないときは "later"。
  async function overviewOf(
    item: DescribedItem,
    signal: AbortSignal,
  ): Promise<Overview | "later" | undefined> {
    const startedAt = deps.clock.now().getTime();
    const { result, trace } = await judgeWithoutTools(
      deps,
      {
        label: LABEL,
        purpose: "readiness",
        prompt: () => itemOverviewPrompt(item, () => deps.ids.generate()),
        format: deps.itemOverviewFormat,
        limits: ITEM_OVERVIEW_LIMITS,
      },
      signal,
    );
    if (waitsForNextRound(result.kind)) return "later";
    deps.log(diagnosis(LABEL, trace, deps.clock.now().getTime() - startedAt));
    return result.kind === "judged"
      ? readItemOverview(result.answer)
      : undefined;
  }

  return async (signal) => {
    // 1件に数秒かかるので、1件ごとに読み直す。描いている間に、終わったタスクか、直された文に、費用をかけないためである。
    while (!signal.aborted) {
      const item = deps.itemOverviews
        .listUndrawn()
        .find((each) => wantsItemOverview(each) && !wasAsked(each));
      if (item === undefined) return;
      // 起こす前に数える。後で数えると、途中の例外のたびに、次の回でまた費用をかけるためである。
      asked.set(item.id, item);
      const overview = await overviewOf(item, signal);
      if (overview === "later") {
        asked.delete(item.id);
        return;
      }
      if (overview !== undefined) {
        deps.itemOverviews.record(item, overview, deps.clock.now());
      }
    }
  };
}
