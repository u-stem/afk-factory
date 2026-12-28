/**
 * 離席と「おかえり」の画面の見本。終えた離席を1つ足す。
 *
 * 画面(`/welcome-back`)の4つの番(PR の危険度が高いものと低いもの、入力待ち、失敗)と、
 * 進んだこと(完了が4件、マージ後の CI 待ちが2件)と、4つのお知らせ(利用の上限、更新、改善案、定期の確認)がそろう形にする。
 * 番のタスクは、見本がすでに足したタスクを使う。進んだタスクは、離席の間に動いた形で、新しく足す。
 * 離席の間の移り変わりは、状態の履歴の番号の範囲で決まるので、足す前の最大の番号を、離席の始めに記録する。
 * 離席の中の動きは、今から遡る分で書く。離席は、2時間41分である。
 *
 * 離席中の幕(`bun preview` の「離席する」)は、見本に書かない。幕は、画面から離席を始めて見る。
 * 見本は自動進行が切なので、始めると自動進行が入り、戻ると切に戻る。
 */

import { sql } from "drizzle-orm";

import type { ScheduledCheckCount } from "@/server/domain/scheduled-check-round";
import { auditProposals, awayPeriods } from "@/server/infrastructure/db/schema";
import { maxStatusChangeIdIn } from "@/server/infrastructure/db/sqlite-away-history";

import { type ShowcaseContext, stableId } from "./context";
import { prRunChanges } from "./implementation";

const MINUTE_MS = 60 * 1000;
const STORE_WEB = "acme/store-web";
const MERGE_SHA = "9".repeat(40);

// 離席の始めと終わり。今から遡る分で書く。
const STARTED_AGO = 165;
const ENDED_AGO = 4;

/** 離席の間に進んだタスク。`doneAgo` がなければ、マージ後の CI を待つところで終わる。 */
type ProgressItem = {
  readonly key: string;
  readonly title: string;
  readonly kind: "feature" | "bug" | "chore";
  readonly pullRequest: number;
  /** 完了にした、または CI の待ちに入った時刻。今から遡る分。 */
  readonly at: number;
  readonly done: boolean;
};

// 新しい順。進んだことの並びと同じにする。
const PROGRESS: readonly ProgressItem[] = [
  {
    key: "away-reviews",
    title: "商品の詳細に、レビューの件数を出す",
    kind: "feature",
    pullRequest: 211,
    at: 20,
    done: true,
  },
  {
    key: "away-coupon",
    title: "カートの合計に、クーポンの割引を反映する",
    kind: "feature",
    pullRequest: 212,
    at: 38,
    done: false,
  },
  {
    key: "away-mail",
    title: "注文の確認メールの宛先が、空になる誤りを直す",
    kind: "bug",
    pullRequest: 213,
    at: 57,
    done: true,
  },
  {
    key: "away-stock",
    title: "検索の結果に、在庫の有無を出す",
    kind: "feature",
    pullRequest: 214,
    at: 78,
    done: false,
  },
  {
    key: "away-cache",
    title: "商品の一覧の取得に、キャッシュを足す",
    kind: "chore",
    pullRequest: 215,
    at: 101,
    done: true,
  },
  {
    key: "away-postcode",
    title: "配送先の住所の入力で、全角の数字を受け取る",
    kind: "bug",
    pullRequest: 216,
    at: 126,
    done: true,
  },
];

// 人の番のタスク。見本がすでに足したタスクの鍵と、今の状態になった時刻(今から遡る分)。並びは、要約の並びである。
const TURNS: readonly { readonly key: string; readonly at: number }[] = [
  { key: "review", at: 52 },
  { key: "revised", at: 61 },
  { key: "awaiting-input", at: 87 },
  { key: "failed", at: 120 },
];

// 利用の上限で止まっていた時間と、ファクトリーが動いた時間、費用。
const LIMITED_MINUTES = 46;
const WORK_MINUTES = 115;
const COST_USD = 12.4;

// 離席の間に流れた定期の確認の、結果ごとの件数。お知らせの行を見せるための値で、定期の確認の画面の見本の結果とは合わせない。
const SCHEDULED_CHECKS = [
  { outcome: "passed", count: 2 },
  { outcome: "item_added", count: 1 },
] as const satisfies readonly ScheduledCheckCount[];

// 離席の間に、新しい版へ更新した形にするための、始めと終わりの版。
const START_TAG = "v0.21.0";
const END_TAG = "v0.22.0";

// 離席の間にできた、扱いが決まっていない改善案の、できた時刻(今から遡る分)。
const PROPOSAL_AGO = 90;

/**
 * 終えた離席を1つ足す。
 *
 * @param context 見本を書く道具。番のタスクと、改善案が、足してあること。
 */
export function seedAway(context: ShowcaseContext): void {
  const { db, ago, addItem, addRun, move, itemId } = context;
  const firstChangeId = maxStatusChangeIdIn(db);

  // 離席の間に進んだタスク。PR を作り、マージされ、CI の結果で完了になる(完了にならないものは、CI を待つまで)。
  // 進んだことの並びは、履歴の番号の新しい順で決まる。古いタスクから足し、番号の順を、起きた順に合わせる。
  for (const item of PROGRESS.toReversed()) {
    const runKey = `${item.key}-1`;
    // CI を待つタスクは、待ちに入った時刻が `at`。完了にしたタスクは、待ちに入ったのが、その8分前になる。
    const mergedAt = item.done ? item.at + 8 : item.at;
    const reviewAt = mergedAt + 14;
    const startAt = reviewAt + 16;
    addItem(item.key, {
      title: item.title,
      kind: item.kind,
      description: "",
      product: "store",
      repository: STORE_WEB,
      createdAgoMinutes: startAt + 40,
    });
    addRun(item.key, runKey, {
      repository: STORE_WEB,
      startedAgoMinutes: startAt,
      durationMinutes: 16,
      result: "succeeded",
      costUsd: 1.2,
      changes: {
        ...prRunChanges({
          repository: STORE_WEB,
          number: item.pullRequest,
          seed: "7",
        }),
        mergeCommitSha: MERGE_SHA,
      },
    });
    move(item.key, "todo", "running", {
      reason: "start",
      agoMinutes: startAt,
      runKey,
    });
    move(item.key, "running", "in_review", {
      reason: "pr_created",
      agoMinutes: reviewAt,
      runKey,
    });
    move(item.key, "in_review", "merge_checking", {
      reason: "pr_merged",
      agoMinutes: mergedAt,
      runKey,
    });
    // マージのコミットの CI が通った記録で、完了にする。サーバーが完了にするのと同じ書き方である。
    if (item.done) context.recordPostMergeCi(runKey, "passed", item.at);
  }
  const lastChangeId = maxStatusChangeIdIn(db);

  // 離席の間にできた、扱いが決まっていない改善案を1つ作る。見本がすでに持つ、未決の案のできた時刻を、離席の間に動かす。
  const proposal = db
    .select({ number: auditProposals.number })
    .from(auditProposals)
    .where(sql`${auditProposals.treatment} = 'open'`)
    .limit(1)
    .get();
  if (proposal === undefined) throw new Error("No open audit proposal");
  db.update(auditProposals)
    .set({ createdAt: ago(PROPOSAL_AGO) })
    .where(sql`${auditProposals.number} = ${proposal.number}`)
    .run();

  db.insert(awayPeriods)
    .values({
      id: stableId("away", "last"),
      startedAt: ago(STARTED_AGO),
      startTag: START_TAG,
      startCommit: null,
      firstChangeId,
      autoRunChangeId: null,
      turnsAtStart: JSON.stringify([]),
      costsAtStart: JSON.stringify({}),
      endedAt: ago(ENDED_AGO),
      lastChangeId,
      endTag: END_TAG,
      endCommit: null,
      turns: JSON.stringify(
        TURNS.map((turn) => ({
          workItemId: itemId(turn.key),
          at: ago(turn.at).getTime(),
        })),
      ),
      workMs: WORK_MINUTES * MINUTE_MS,
      costUsd: COST_USD,
      limitedMs: LIMITED_MINUTES * MINUTE_MS,
      scheduledChecks: JSON.stringify(SCHEDULED_CHECKS),
    })
    .run();
}
