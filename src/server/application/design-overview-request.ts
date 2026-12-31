import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import {
  designText,
  overviewPrompt,
} from "@/server/application/run-work-item-overview-prompts";
import type { RunDesign } from "@/server/domain/design";
import {
  readOverview,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { documentApproved } from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";
import type { WorkItem } from "@/server/domain/work-item";

/** 要点にまとめる設計と、その前提。 */
export type DesignToSummarize = {
  readonly item: Pick<WorkItem, "title" | "description">;
  readonly design: RunDesign;
  /** 設計が前提にした要件。なければ undefined。 */
  readonly requirements: RunRequirements | undefined;
};

/** エージェントに、設計を要点にまとめさせる頼みと、答えの読み方。 */
export type DesignOverviewRequest = {
  readonly prompt: () => string;
  readonly jsonSchema: string;
  /** エージェントの構造化した答えを読む。形が合わないか、結論がなければ undefined。 */
  readonly read: (answer: unknown) => RecordedOverview | undefined;
};

/**
 * 設計を要点にまとめさせる頼みを作る。実行の中でまとめるときと、確認を待つ間にまとめ直すときが、同じ頼みを使う。
 *
 * @param format 結果の形。
 * @param target まとめる設計。
 * @param nextNonce 区切りの名前に付ける値を作る関数。
 */
export function designOverviewRequest(
  format: DesignOverviewFormat,
  { item, design, requirements }: DesignToSummarize,
  nextNonce: () => string,
): DesignOverviewRequest {
  // 承認した要件の点は、人が前に答えているので、聞き直さない。
  const open = {
    requirements:
      requirements === undefined || documentApproved(requirements)
        ? []
        : requirements.openQuestions,
    design: design.openQuestions,
  };
  const drawn = design.mockup?.outcome === "drawn";
  return {
    prompt: () =>
      overviewPrompt(
        {
          title: item.title,
          description: item.description,
          design,
          requirements,
          open: [...open.requirements, ...open.design],
          drawn,
        },
        nextNonce,
      ),
    jsonSchema: drawn ? format.jsonSchemaWithMockup : format.jsonSchema,
    read: (answer) =>
      readOverview(format.parse(answer), open, {
        text: designText(design),
        files: design.files,
        decision: design.decision,
      }),
  };
}
