/**
 * 指摘の修正を待つレビューの見本。一覧の「結果待ち」の区切りに並ぶ。
 *
 * ファクトリーが作った PR のレビューが指摘を書き、元の項目が、その修正の実行を始めた後の形で足す。
 *
 * 修正の実行は、利用者が一時停止した形にする。進行中の実行は、サーバーが起動のときに一時停止にするので、見本に書けないため。
 * 一時停止の修正の実行も、サーバーは「直している」とみなすので、自動進行と「PR のレビュー」が切でも、レビューの項目は待ちになる。
 */

import type { ShowcaseContext } from "./context";
import { seedFindingFixStart } from "./skipped-rereview";

const ORIGIN_KEY = "fix-paused";

/** 指摘の修正を待つ、レビューの項目の鍵。 */
export const FIX_WAITING_REVIEW_KEY = "review-fix-waiting";

const CREATED_AGO_MINUTES = 300;
const FIX_ACTIVE_MINUTES = 4;
// 修正の実行は、元の項目を登録した45分後に始まる(`seedFindingFixStart`)。
const PAUSED_AGO_MINUTES = CREATED_AGO_MINUTES - 45 - FIX_ACTIVE_MINUTES;

/**
 * 修正の途中で一時停止した元の項目と、その修正を待つレビューの項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedFindingFixWait(context: ShowcaseContext): void {
  const { fixRunId, fixRunKey } = seedFindingFixStart(context, {
    originKey: ORIGIN_KEY,
    originTitle: "注文の一覧に、支払い方法の列を足す",
    originDescription: "注文の一覧で、支払い方法を見られるようにする。",
    reviewKey: FIX_WAITING_REVIEW_KEY,
    reviewTitle: "acme/store-web#79 のレビュー",
    pullRequest: {
      id: "PR_store_web_79",
      repository: "acme/store-web",
      number: 79,
      labeledAt: "2026-12-02T12:30:00.000Z",
    },
    reviewedSeed: "9",
    report: {
      summary:
        "注文の一覧に、支払い方法の列を足す変更。空の値の扱いが漏れている。",
      findings: [
        {
          path: "src/orders/payment-cell.tsx",
          line: 12,
          label: "must",
          depth: "reproduced",
          aspect: null,
          title: "支払い方法がない注文で、列が壊れる",
          body: "下書きの注文は、支払い方法が null である。空の欄を出す。",
          checked: [],
        },
      ],
      checked: ["支払い方法が複数ある注文の表示"],
    },
    createdAgoMinutes: CREATED_AGO_MINUTES,
  });
  context.runs.update(fixRunId, {
    phase: "implementing",
    costUsd: 0.3,
    activeMs: FIX_ACTIVE_MINUTES * 60 * 1000,
  });
  context.move(ORIGIN_KEY, "running", "paused", {
    reason: "pause",
    actor: "human",
    agoMinutes: PAUSED_AGO_MINUTES,
    runKey: fixRunKey,
    run: {
      result: "paused",
      pauseReason: "user",
      pausedAt: context.ago(PAUSED_AGO_MINUTES),
    },
  });
}
