import { z } from "zod";

import type { ItemOverviewFormat } from "@/server/application/ports/item-overview-format";
import {
  ITEM_OVERVIEW_SIZES as SIZES,
  type ItemOverview,
} from "@/server/domain/item-overview";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import {
  FLOW_STEP,
  flowFigure,
  line,
  TABLE_ROW,
  tableFigure,
} from "@/server/infrastructure/overview-figure-format";

// 頼む形と、保存する形は同じである。欄は、画面で上から読まれる順に並べる。
const overview = z.strictObject({
  before: line(SIZES.change),
  after: line(SIZES.change),
  changes: z.array(line(SIZES.item)).max(SIZES.changes),
  figure: z
    .discriminatedUnion("kind", [flowFigure(FLOW_STEP), tableFigure(TABLE_ROW)])
    .nullable(),
  cautions: z.array(line(SIZES.warning)).max(SIZES.cautions),
  undecided: z.array(line(SIZES.item)).max(SIZES.undecided),
  notDoing: z.array(line(SIZES.item)).max(SIZES.notDoing),
});

/** タスクの説明の要点の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const ITEM_OVERVIEW_FORMAT: ItemOverviewFormat = {
  jsonSchema: toAgentJsonSchema(overview),
  parse(value) {
    return overview.safeParse(value).data;
  },
};

/**
 * 保存した要点を読み戻す。
 *
 * @param text 列の値。
 * @returns 要点。読み戻せなければ null。画面は、説明の全文を見せる。
 */
export function parseStoredItemOverview(text: string): ItemOverview | null {
  try {
    return overview.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
