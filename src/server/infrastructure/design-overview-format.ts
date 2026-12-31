import { z } from "zod";

import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import {
  OVERVIEW_QUESTIONS_MAX,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { OVERVIEW_SIZES } from "@/server/domain/overview";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { ASKED_QUESTION } from "@/server/infrastructure/asked-question-format";
import { overviewFields } from "@/server/infrastructure/overview-format";

const question = ASKED_QUESTION.extend({ points: z.array(z.int()).min(1) });

// 件数と長さの上限は、頼む形に書く。上限を超える答えは、決まった形でないものとして扱う。
// 点と選択肢の番号の範囲は、頼む形では比べられない。読む側(`readOverview`)が、合わないものを落とす。
const overviewAsked = z.strictObject({
  ...overviewFields(OVERVIEW_SIZES.blocks),
  questions: z.array(question).max(OVERVIEW_QUESTIONS_MAX),
});

// 保存した図解の形。問いは、点の番号ではなく、点の文を持つ。問いの仕組みより前の図解は、欄を持たない。
const overviewStored = overviewAsked.extend({
  questions: z
    .array(question.extend({ points: z.array(z.string()) }))
    .default([]),
  requirementPoints: z.array(z.string()).default([]),
});

/** 設計の図解の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const DESIGN_OVERVIEW_FORMAT: DesignOverviewFormat = {
  jsonSchema: toAgentJsonSchema(overviewAsked),
  parse(value) {
    return overviewAsked.safeParse(value).data;
  },
};

/**
 * 保存した図解を読み戻す。
 *
 * @param text 列の値。
 * @returns 図解。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredOverview(
  text: string | null,
): RecordedOverview | undefined {
  try {
    return overviewStored.safeParse(JSON.parse(text ?? "null")).data;
  } catch {
    return undefined;
  }
}
