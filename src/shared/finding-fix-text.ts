import type { Metrics, Run, WorkItemSummary } from "@/shared/api-types";

/**
 * 指摘の直し方の状態。API の実行の `findingFixes` の `status` である。
 *
 * - `fixing`: 依頼が並んでいるか、修正の実行が動いている
 * - `fixed`: 修正の実行が、直したと答え、コミットを push した
 * - `declined`: 修正の実行が、直さないと決めた
 * - `answered`: 修正の実行が、指摘に答えた。質問への答えもここに入る
 * - `failed`: 指摘を運んだ修正の実行が、失敗したか、中止された
 */
export type FindingFixStatus = Run["findingFixes"][number]["status"];

/** 指摘の直し方の状態の表示名。結果のタブと、状況のタブの修正の回と、`afktory show` が、指摘に添える。 */
export const FINDING_FIX_LABELS = {
  fixing: "修正中",
  fixed: "修正済み",
  declined: "見送り",
  answered: "回答済み",
  failed: "修正に失敗",
} as const satisfies Record<FindingFixStatus, string>;

/**
 * 期間の数字が、元のタスクに渡した指摘を分ける結果。API の `reviews.findingOutcomes` の鍵である。
 *
 * 指摘の直し方の状態(`FindingFixStatus`)に、状態を言えないもの(`undetermined`)を足したものである。
 */
export type FindingOutcome =
  keyof Metrics["reviews"]["findingOutcomes"]["counts"];

/**
 * 指摘の結果の並び。`afktory metrics` の表の列と、画面の行が、この順に並べる。
 *
 * サーバーの `FINDING_OUTCOMES`(`src/server/domain/metrics.ts`)を写したものである。
 * 値と順の SSOT はサーバー側にあり、ここは同じ値を同じ順で持つ。テストが、サーバーの並びと突き合わせる。
 */
export const FINDING_OUTCOMES: readonly FindingOutcome[] = [
  "fixed",
  "declined",
  "answered",
  "failed",
  "fixing",
  "undetermined",
];

/**
 * 指摘の結果の表示名。直し方の状態の表示名(`FINDING_FIX_LABELS`)に、状態を言えないものを足す。
 *
 * 「状態なし」は、人が取り下げた依頼の指摘など、言えることがない指摘である。
 */
export const FINDING_OUTCOME_LABELS = {
  ...FINDING_FIX_LABELS,
  undetermined: "状態なし",
} as const satisfies Record<FindingOutcome, string>;

/** 見送った指摘と答えた指摘の下に出す、修正の実行が書いた文の見出し。 */
export const FINDING_REPLY_LABELS = {
  declined: "見送りの理由",
  answered: "回答",
} as const satisfies Partial<Record<FindingFixStatus, string>>;

/**
 * 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているもの。API の詳細の `findingFixWait` である。
 *
 * - `fix_queued`: 修正の依頼が並んでいて、始まるのを待っている
 * - `fix_update_hold`、`fix_update_pending`: 修正の依頼が並んでいるが、更新の準備か、自動の更新の待ちで、始まらない
 * - `fix_usage_threshold`、`fix_usage_limit`: 修正の依頼が並んでいるが、使用率か利用の上限で、始まらない
 * - `fix_running`: 修正の実行が動いている
 * - `rereview_pending`: 修正が push された。再レビューをまだ判断していない
 */
export type FindingFixWait = NonNullable<WorkItemSummary["findingFixWait"]>;

/**
 * PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものと、レビューのタスクの番号。API の `factoryWait` である。
 *
 * 理由の値の意味は、サーバーの `PullRequestWaitReason`(`src/server/domain/pull-request-wait.ts`)にある。
 * 番号は、修正依頼を待つとき(`change_request_queued`)だけ null である。
 */
export type FactoryWait = NonNullable<WorkItemSummary["factoryWait"]>;
