/** 設計に添える、画面のモックアップの見本。 */

import type { MockupResult } from "@/server/domain/design-mockup";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";

import type { ShowcaseContext } from "./context";

/** 画面のモックアップの HTML。見本の設計(`redoneDesignOutput`)の画面を、変更の前と後で描く。 */
export const MOCKUP_HTML = await Bun.file(
  new URL("mockup.html", import.meta.url),
).text();

/**
 * 設計に添える、画面のモックアップの記録を足す。サーバーと同じく、設計を書いた後、承認の前に足す。
 *
 * @param context 見本を書く道具。
 * @param input `runKey` は、設計を書いた実行の鍵。`agoMinutes` は、今から何分前か。
 * @param result 見本を作った結果。
 */
export function recordMockup(
  { db, runId, ago }: ShowcaseContext,
  input: { readonly runKey: string; readonly agoMinutes: number },
  result: MockupResult,
): void {
  createSqliteDesignMockupRepository(db).record({
    runId: runId(input.runKey),
    costUsd: 0.4,
    activeMs: 60 * 1000,
    createdAt: ago(input.agoMinutes),
    ...result,
  });
}

/**
 * 描けた画面のモックアップの記録を足す。
 *
 * @param context 見本を書く道具。
 * @param input `recordMockup` と同じ。
 */
export function recordDrawnMockup(
  context: ShowcaseContext,
  input: { readonly runKey: string; readonly agoMinutes: number },
): void {
  recordMockup(context, input, {
    outcome: "drawn",
    reason: null,
    html: MOCKUP_HTML,
    assumptions: ["打つたびに絞り込み、「検索」のボタンは置きません。"],
    openPoints: [],
  });
}
