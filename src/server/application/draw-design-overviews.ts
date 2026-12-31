import { designOverviewRequest } from "@/server/application/design-overview-request";
import { livePausedRuns } from "@/server/application/paused-runs";
import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import type { DesignOverviewRepository } from "@/server/application/ports/design-overview-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import { requirementsOfDesign } from "@/server/application/requirements-of-design";
import {
  diagnosis,
  judgeWithoutTools,
  type ToollessJudgementDeps,
  waitsForNextRound,
} from "@/server/application/toolless-judgement";
import type { RunDesign } from "@/server/domain/design";
import {
  OVERVIEW_LIMITS,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import {
  documentApproved,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import type { WorkItem } from "@/server/domain/work-item";

type Deps = ToollessJudgementDeps & {
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly runRequirements: Pick<RunRequirementsRepository, "findLatestOfFlow">;
  readonly designOverviews: DesignOverviewRepository;
  readonly designOverviewFormat: DesignOverviewFormat;
  readonly ids: IdGenerator;
  /** 診断の1行を、ログに残す。タスクの文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
};

/** 人の確認を待っているのに、読める要点がない設計。 */
type BareDesign = {
  readonly run: Run;
  readonly item: WorkItem;
  readonly design: RunDesign;
};

// 判断の名前。ログの文に入る。
const LABEL = "design overview";

const keyOf = ({ run, design }: BareDesign) => `${run.id} ${design.digest}`;

/**
 * 人の確認を待つ設計のうち、読める要点がないものを、まとめ直す関数を作る。
 *
 * 要点は、門で止まる直前に、実行の中でまとめる(`drawOverview`)。そこでまとめられなかった設計と、要点の形を替える前に止まった設計は、全文しか出ないまま、人を待ち続ける。
 * 同じ設計に頼むのは、サーバーが動いている間に1回だけである。まとめられない設計に、費用をかけ続けないためである。
 * 新しい作業の開始を止めている間と、ログインか利用の上限で起こせなかったときは、頼んだことに数えず、次の回に頼む。
 *
 * @param deps 設計と要点の保存先と、道具を渡さない判断の部品。
 * @returns 1回分の仕事をする関数。止める合図を受ける。合図が出たら、動いているエージェントを止め、次の設計に進まない。
 */
export function createDrawDesignOverviews(
  deps: Deps,
): (signal: AbortSignal) => Promise<void> {
  const asked = new Set<string>();

  function listBare(): readonly BareDesign[] {
    return livePausedRuns(deps)
      .filter(
        ({ pauseReason, resumeRequestedAt }) =>
          pauseReason === GATE_DOCUMENTS.design.reviewReason &&
          resumeRequestedAt === null,
      )
      .flatMap((run) => {
        const item = deps.workItems.findById(run.workItemId);
        const design = deps.runDesigns.findByRun(run.id);
        return item === undefined ||
          design === undefined ||
          design.overview !== undefined ||
          documentApproved(design)
          ? []
          : [{ run, item, design }];
      });
  }

  // 起こせなかったが、次の回には起こせるかもしれないときは "later"。
  async function overviewOf(
    { run, item, design }: BareDesign,
    signal: AbortSignal,
  ): Promise<RecordedOverview | "later" | undefined> {
    const startedAt = deps.clock.now().getTime();
    const request = designOverviewRequest(
      deps.designOverviewFormat,
      {
        item,
        design,
        requirements: requirementsOfDesign(deps.runRequirements, run, item),
      },
      () => deps.ids.generate(),
    );
    const { result, trace } = await judgeWithoutTools(
      deps,
      {
        label: LABEL,
        purpose: "plan",
        prompt: request.prompt,
        format: { jsonSchema: request.jsonSchema, parse: request.read },
        limits: {
          budgetUsd: OVERVIEW_LIMITS.capUsd,
          timeoutMs: OVERVIEW_LIMITS.capMs,
        },
      },
      signal,
    );
    if (waitsForNextRound(result.kind)) return "later";
    deps.log(diagnosis(LABEL, trace, deps.clock.now().getTime() - startedAt));
    return result.kind === "judged" ? result.answer : undefined;
  }

  return async (signal) => {
    // 1件に数十秒かかることがあるので、1件ごとに読み直す。
    while (!signal.aborted) {
      const target = listBare().find((each) => !asked.has(keyOf(each)));
      if (target === undefined) return;
      // 起こす前に数える。後で数えると、途中の例外のたびに、次の回でまた費用をかけるためである。
      asked.add(keyOf(target));
      const overview = await overviewOf(target, signal);
      if (overview === "later") {
        asked.delete(keyOf(target));
        return;
      }
      // 待つ間に、承認か、やり直しか、中止をされていれば、捨てる。
      const waits = listBare().some((each) => keyOf(each) === keyOf(target));
      if (overview !== undefined && waits) {
        deps.designOverviews.record({
          runId: target.run.id,
          overview,
          createdAt: deps.clock.now(),
        });
      }
    }
  };
}
