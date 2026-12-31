import { CI_FIX_LIMIT } from "@/server/domain/ci-repair";
import { AUTOMATED_REVISION_LIMIT } from "@/server/domain/comment-intake";
import { GATE_REDO_LIMITS } from "@/server/domain/gate-document";
import { IMPROVEMENT_OPEN_ITEM_LIMIT } from "@/server/domain/improvement-proposal";
import { INVESTIGATION_REPORTED_LIMIT } from "@/server/domain/investigation";
import { ISSUE_OPEN_ITEM_LIMIT } from "@/server/domain/issue-intake";
import {
  AUDIT_DAILY_SAMPLE_LIMIT,
  AUDIT_OPEN_ITEM_LIMIT,
} from "@/server/domain/merged-audit";
import { MOCKUP_REDO_LIMITS } from "@/server/domain/mockup-revision";
import {
  FINDING_FIX_LIMIT,
  REREVIEW_LIMIT,
  REVIEW_OPEN_ITEM_LIMIT,
} from "@/server/domain/pull-request-review";
import { MCP_OPEN_ITEM_LIMIT } from "@/server/domain/work-item";

/**
 * 設定で変えられる、回数と件数の上限の項目名。
 *
 * - `findingFixLimit`: 1つの PR で、レビューの指摘の自動修正を続ける回数
 * - `rereviewLimit`: 1つの PR で、返信を受けた自動の再レビューを続ける回数
 * - `ciFixLimit`: 1つの PR で、人の依頼を挟まずに、CI の失敗の修正を続ける回数
 * - `automatedRevisionLimit`: 1つの PR で、人の依頼を挟まずに、修正の実行を続ける回数
 * - `gateRedoLimit`: 1つの流れで、要件か設計のやり直しを、それぞれ頼める回数
 * - `mockupRedoLimit`: 1つの設計で、画面のモックアップの直しを頼める回数
 * - `mcpOpenItemLimit`: MCP の入口から足した、終わっていないタスクの数
 * - `issueOpenItemLimit`: Issue から足した、終わっていないタスクの数
 * - `pullRequestOpenItemLimit`: PR から足した、終わっていないレビューのタスクの数
 * - `reportedInvestigationLimit`: 確認待ちの調査の数
 * - `improvementOpenItemLimit`: 終わっていない再発防止の数
 * - `auditOpenItemLimit`: 終わっていない監査の数
 * - `auditDailySampleLimit`: 監査の抜き取りの、1日の数
 */
export const COUNT_LIMIT_KEYS = [
  "findingFixLimit",
  "rereviewLimit",
  "ciFixLimit",
  "automatedRevisionLimit",
  "gateRedoLimit",
  "mockupRedoLimit",
  "mcpOpenItemLimit",
  "issueOpenItemLimit",
  "pullRequestOpenItemLimit",
  "reportedInvestigationLimit",
  "improvementOpenItemLimit",
  "auditOpenItemLimit",
  "auditDailySampleLimit",
] as const;

/** 回数と件数の上限の、設定の項目名。 */
export type CountLimitKey = (typeof COUNT_LIMIT_KEYS)[number];

/** 回数と件数の上限の、設定の値。 */
export type CountLimitSettings = Readonly<Record<CountLimitKey, number>>;

/** 回数と件数の上限の既定。値は、数を判定する関数の隣の定数が持つ。 */
export const DEFAULT_COUNT_LIMIT_SETTINGS: CountLimitSettings = {
  findingFixLimit: FINDING_FIX_LIMIT,
  rereviewLimit: REREVIEW_LIMIT,
  ciFixLimit: CI_FIX_LIMIT,
  automatedRevisionLimit: AUTOMATED_REVISION_LIMIT,
  gateRedoLimit: GATE_REDO_LIMITS.limit,
  mockupRedoLimit: MOCKUP_REDO_LIMITS.limit,
  mcpOpenItemLimit: MCP_OPEN_ITEM_LIMIT,
  issueOpenItemLimit: ISSUE_OPEN_ITEM_LIMIT,
  pullRequestOpenItemLimit: REVIEW_OPEN_ITEM_LIMIT,
  reportedInvestigationLimit: INVESTIGATION_REPORTED_LIMIT,
  improvementOpenItemLimit: IMPROVEMENT_OPEN_ITEM_LIMIT,
  auditOpenItemLimit: AUDIT_OPEN_ITEM_LIMIT,
  auditDailySampleLimit: AUDIT_DAILY_SAMPLE_LIMIT,
};

// 上限ごとの最大。打ち間違いで、費用と確認待ちが膨らむのを防ぐ。
const COUNT_LIMIT_MAXIMUMS: CountLimitSettings = {
  findingFixLimit: 10,
  rereviewLimit: 10,
  ciFixLimit: 10,
  automatedRevisionLimit: 10,
  gateRedoLimit: 10,
  mockupRedoLimit: 10,
  mcpOpenItemLimit: 100,
  issueOpenItemLimit: 100,
  pullRequestOpenItemLimit: 100,
  reportedInvestigationLimit: 20,
  improvementOpenItemLimit: 5,
  auditOpenItemLimit: 5,
  auditDailySampleLimit: 10,
};

/** 回数と件数の上限の項目ごとの、範囲の決まり。最小が1なのは、止めるのは、入切の設定の役目であるため。 */
export const COUNT_LIMIT_RULES = COUNT_LIMIT_KEYS.map((field) => ({
  field,
  min: 1,
  max: COUNT_LIMIT_MAXIMUMS[field],
  integer: true,
}));
