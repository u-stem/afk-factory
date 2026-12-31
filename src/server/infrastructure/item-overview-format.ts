import { z } from "zod";

import type { ItemOverviewFormat } from "@/server/application/ports/item-overview-format";
import { ITEM_OVERVIEW_BLOCKS_MAX } from "@/server/domain/item-overview";
import type { Overview } from "@/server/domain/overview";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { overviewFields } from "@/server/infrastructure/overview-format";

// 頼む形と、保存する形は同じである。
const overview = z.strictObject(overviewFields(ITEM_OVERVIEW_BLOCKS_MAX));

/** タスクの説明の図解の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const ITEM_OVERVIEW_FORMAT: ItemOverviewFormat = {
  jsonSchema: toAgentJsonSchema(overview),
  parse(value) {
    return overview.safeParse(value).data;
  },
};

/**
 * 保存した図解を読み戻す。
 *
 * @param text 列の値。
 * @returns 図解。読み戻せなければ null。画面は、説明の全文を見せる。
 */
export function parseStoredItemOverview(text: string): Overview | null {
  try {
    return overview.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
