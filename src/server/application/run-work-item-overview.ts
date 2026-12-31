import {
  roleUsageOf,
  type RunContext,
  runLeftOf,
} from "@/server/application/run-work-item-context";
import { optionalLaunchFailure } from "@/server/application/run-work-item-optional-launch";
import {
  designText,
  overviewPrompt,
} from "@/server/application/run-work-item-overview-prompts";
import type { RunDesign } from "@/server/domain/design";
import {
  OVERVIEW_LIMITS,
  readOverview,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { documentApproved } from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import { grantedCap } from "@/server/domain/stage-cap";

// 要点のセッションの役割。
const ROLE: SecondarySessionRole = "design_overview";

/**
 * 記録した設計を、承認する人が読む要点にまとめさせて、記録する。人の確認で止まる直前に流す。
 *
 * 止まらない実行には頼まない。見る人がいないためである。要点がすでにあれば、頼み直さない。
 * 道具も MCP サーバーも持たない、新しいセッションを1回だけ起動する。設計を書いたセッションを続けると、その長い文脈の分だけ、費用がかかるためである。
 * まとめられなかったときは、理由をログに残し、要点なしで進む。画面は、設計の全文を見せる。
 * 止める合図(`RunStopped`)と、拡張の食い違い(`extension_mismatch`)のほかは、何があっても投げない。
 *
 * @param context 設計を記録した実行。
 * @param requirements 設計が前提にした要件。なければ undefined。
 */
export async function drawOverview(
  context: RunContext,
  requirements: RunRequirements | undefined,
): Promise<void> {
  const { deps, run } = context;
  const design = deps.runDesigns.findByRun(run.id);
  if (design === undefined || design.overview !== undefined) return;
  try {
    const overview = await askForOverview(context, design, requirements);
    if (overview === undefined) {
      logUndrawn(context, "reason=no_overview");
      return;
    }
    deps.designOverviews.record({
      runId: run.id,
      overview,
      createdAt: deps.clock.now(),
    });
  } catch (error) {
    logUndrawn(context, optionalLaunchFailure(error).log);
  }
}

async function askForOverview(
  context: RunContext,
  design: RunDesign,
  requirements: RunRequirements | undefined,
): Promise<RecordedOverview | undefined> {
  const { deps, item } = context;
  // 承認した要件の点は、人が前に答えているので、聞き直さない。
  const open = {
    requirements:
      requirements === undefined || documentApproved(requirements)
        ? []
        : requirements.openQuestions,
    design: design.openQuestions,
  };
  // 上限は、役割の合計に掛かる。実行を再開しても、増やさない。
  const session = context.secondarySession(ROLE, {
    cap: grantedCap(OVERVIEW_LIMITS, {
      spent: roleUsageOf(context, ROLE),
      left: runLeftOf(context),
      reserve: OVERVIEW_LIMITS,
    }),
    fresh: true,
  });
  const drawn = design.mockup?.outcome === "drawn";
  const answered = await session.answer(
    overviewPrompt(
      {
        title: item.title,
        description: item.description,
        design,
        requirements,
        open: [...open.requirements, ...open.design],
        drawn,
      },
      () => deps.ids.generate(),
    ),
    drawn
      ? deps.designOverviewFormat.jsonSchemaWithMockup
      : deps.designOverviewFormat.jsonSchema,
    launchPurposeOfRole(ROLE),
  );
  return readOverview(
    deps.designOverviewFormat.parse(answered.structuredOutput),
    open,
    { text: designText(design), files: design.files },
  );
}

function logUndrawn({ deps, run }: RunContext, log: unknown): void {
  deps.logError(
    `The overview of the design of run ${run.id} was not drawn:`,
    log,
  );
}
