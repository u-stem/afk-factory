import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  CLOSE_REASONS,
  FAILURE_KINDS,
  PAUSE_REASONS,
  RUN_PHASES,
  RUN_RESULTS,
} from "@/server/domain/run";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";

// MCP の入口がツールの結果として返す形。`tools/list` の `outputSchema` と、結果を作るときの検査に、同じ定義を使う。
// 結果は、ここに書いた項目だけを返す。ユースケースが項目を足しても、ここに足すまでは、ツールの結果に出ない。
// リポジトリやエージェントが書いた文(失敗の詳細、拡張の名前、セッション)は、ここに持たない(docs/guide/mcp.md の「返さないもの」)。

const isoTime = z.string();
const count = z.int().nonnegative();

const runSummary = z.object({
  phase: z.enum(RUN_PHASES),
  fixCount: count,
  result: z.enum(RUN_RESULTS),
  failureKind: z.enum(FAILURE_KINDS).nullable(),
  startedAt: isoTime,
  prNumber: z.int().nullable(),
  prUrl: z.string().nullable(),
  pauseReason: z.enum(PAUSE_REASONS).nullable(),
  resumeRequested: z.boolean(),
  activeMs: count,
  pausedMs: count,
  resumesAt: isoTime.nullable(),
});

// 設定のファイルがなくて着手できない項目に添える、リポジトリの準備の状況。リポジトリやエージェントが書いた文は持たない。
const itemPreparation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("drafting"), queued: z.boolean() }),
  z.object({ kind: z.literal("verify_queued") }),
  z.object({ kind: z.literal("verifying") }),
  z.object({ kind: z.literal("in_review"), prNumber: z.int().positive() }),
  z.object({ kind: z.literal("dismissed") }),
  z.object({ kind: z.literal("failed") }),
  z.object({ kind: z.literal("config_missing") }),
]);

/** 作業項目の一覧の1行。 */
export const workItemSummary = z.object({
  id: z.string(),
  number: z.int().positive(),
  kind: z.enum(WORK_ITEM_KINDS),
  title: z.string(),
  source: z.enum(WORK_ITEM_SOURCES),
  status: z.enum(WORK_ITEM_STATUSES),
  productId: z.string().nullable(),
  createdAt: isoTime,
  finishedAt: isoTime.nullable(),
  run: runSummary.nullable(),
  // 実際に使うリポジトリ。決まらなければ null。終わった項目は、決める読みをしないので、欄ごと持たない。
  repository: z.string().nullable().optional(),
  startBlocker: z.string().nullable(),
  // 着手できない理由が `missing_config` のときの、リポジトリの準備の状況。ほかは null。
  preparation: itemPreparation.nullable(),
});

const configIssue = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("json") }),
  z.object({
    kind: z.literal("shape"),
    path: z.string(),
    problem: z.enum(["missing", "empty", "invalid"]),
  }),
]);

/** 作業項目1件の全体。 */
export const workItemDetail = z.object({
  id: z.string(),
  number: z.int().positive(),
  kind: z.enum(WORK_ITEM_KINDS),
  title: z.string(),
  description: z.string(),
  source: z.enum(WORK_ITEM_SOURCES),
  status: z.enum(WORK_ITEM_STATUSES),
  productId: z.string().nullable(),
  repository: z.string().nullable(),
  startBlocker: z.string().nullable(),
  preparation: itemPreparation.nullable(),
  configIssues: z
    .object({ items: z.array(configIssue), omitted: count })
    .nullable(),
  canceledMidRun: z.boolean(),
  createdAt: isoTime,
  updatedAt: isoTime,
});

/** 実行の記録1回分。 */
export const runRecord = z.object({
  id: z.string(),
  attempt: z.int().positive(),
  repository: z.string(),
  branch: z.string(),
  startSha: z.string().nullable(),
  phase: z.enum(RUN_PHASES),
  fixCount: count,
  result: z.enum(RUN_RESULTS),
  failureKind: z.enum(FAILURE_KINDS).nullable(),
  startedAt: isoTime,
  finishedAt: isoTime.nullable(),
  activeMs: count,
  costUsd: z.number(),
  prNumber: z.int().nullable(),
  prUrl: z.string().nullable(),
  pauseReason: z.enum(PAUSE_REASONS).nullable(),
  resumeRequested: z.boolean(),
  pausedMs: count,
  resumesAt: isoTime.nullable(),
  closeReason: z.enum(CLOSE_REASONS).nullable(),
  prClosed: z.boolean(),
});

const attention = z.discriminatedUnion("kind", [
  z.object({
    key: z.string(),
    kind: z.literal("start_blocked"),
    reason: z.string(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("review_backlog"),
    inReviewCount: count,
  }),
  // 設定の案が人を待っている。人が動くまで、そのリポジトリの作業項目は着手できない。承認や作り直しは、画面だけでする。
  z.object({
    key: z.string(),
    kind: z.literal("draft_awaiting_approval"),
    repository: z.string(),
    productId: z.string(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("draft_failed"),
    repository: z.string(),
    productId: z.string(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("decision_needed"),
    reason: z.enum(PAUSE_REASONS),
    workItemId: z.string(),
    title: z.string(),
    productId: z.string().nullable(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("repeated_failure"),
    failureKind: z.enum(FAILURE_KINDS),
    workItemId: z.string(),
    title: z.string(),
  }),
]);

/** ファクトリーの今の状態。 */
export const factoryStatus = z.object({
  settings: z.object({ autoRun: z.boolean() }),
  login: z.object({ loggedIn: z.boolean(), expiresAt: isoTime.nullable() }),
  running: z.boolean(),
  // 枠を使っているリポジトリの準備の流れ。案を作っているか、承認した設定を確かめている間だけ。
  preparing: z.enum(["drafting", "verifying"]).nullable(),
  idleReason: z.string().nullable(),
  inReviewCount: count,
  pausedCount: count,
  usageLimitEndsAt: isoTime.nullable(),
  attention: z.array(attention),
});

/** プロダクトの一覧。 */
export const productList = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      repositories: z.array(z.string()),
    }),
  ),
});

/** 未完了の一覧。 */
export const workItemList = z.object({
  items: z.array(workItemSummary),
  doneCount: count,
  doneCountByProduct: z.record(z.string(), count),
});

/** 終わった項目の一覧の1回分。 */
export const finishedList = z.object({
  items: z.array(workItemSummary),
  hasMore: z.boolean(),
});

/** 1件と、その実行の記録。 */
export const workItemWithRuns = z.object({
  item: workItemDetail,
  runs: z.array(runRecord),
});

const ratio = z.object({ numerator: count, denominator: count });

/** 期間の数字。出せない数字は null。 */
export const metrics = z.object({
  pullRequestCount: count,
  mergedCount: count,
  closedCount: count,
  closeReasonCounts: z.object({
    intent: count,
    approach: count,
    defect: count,
    too_big: count,
    other: count,
    unset: count,
  }),
  mergedWithoutHumanCommits: ratio,
  humanCommitTotal: count,
  uncountedMergeCount: count,
  averageFixCount: z.number().nullable(),
  stoppedRuns: ratio,
  retryCount: count,
  medianMsToPullRequest: z.number().nullable(),
  costUsdPerMerge: z.number().nullable(),
  activeMsPerMerge: z.number().nullable(),
});

/** 足した項目の ID。 */
export const addedItem = z.object({ id: z.string() });

/** 操作を受け付けたこと。 */
export const acknowledged = z.object({ ok: z.literal(true) });

/** 自動進行の今の状態。 */
export const autoRunState = z.object({ autoRun: z.boolean() });

// 読み取り専用の配列と項目も受ける。ユースケースの結果は、読み取り専用の型で持つ。
type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

/**
 * ツールの成功の結果を作る。
 *
 * 値は `schema` で解いて返す。`schema` にない項目は落ちる。形が合わなければ投げる(呼び出し側の `respond` が、内部の誤りとして受ける)。
 *
 * @param schema ツールの `outputSchema` と同じ定義。
 * @param value 結果にしたい値。
 * @returns テキストと構造化した内容の両方に、同じ JSON を持つ結果。
 */
export function success<S extends z.ZodType<Record<string, unknown>>>(
  schema: S,
  value: DeepReadonly<z.input<S>>,
): CallToolResult {
  const parsed = schema.parse(value);
  return {
    content: [{ type: "text", text: JSON.stringify(parsed) }],
    structuredContent: parsed,
  };
}
