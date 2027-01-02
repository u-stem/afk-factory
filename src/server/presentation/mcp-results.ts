import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

import { INTAKE_FAILURE_REASONS } from "@/server/application/github-intake-status";
import { CI_FILE_CHANGES } from "@/server/application/list-ci-files";
import { REPO_CONFIG_PROBLEMS } from "@/server/application/ports/repo-config";
import { WORKFLOW_UNREAD_REASONS } from "@/server/application/read-workflow-changes";
import { AGENT_NAME_PATTERN } from "@/server/domain/agent-telemetry";
import { AUTO_REVIEW_REASONS } from "@/server/domain/auto-review";
import { CHANGE_REQUEST_ENTRY_KINDS } from "@/server/domain/change-request";
import {
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_SIZE_KEYS,
} from "@/server/domain/change-size";
import { CI_FILE_KINDS } from "@/server/domain/ci-files";
import {
  CI_FAILURE_CAUSES,
  CI_REPAIR_REASONS,
} from "@/server/domain/ci-repair";
import { CODEX_LOGIN_STATES } from "@/server/domain/codex-login-state";
import { TURN_TIMINGS } from "@/server/domain/design-decision";
import type { MockupSummary } from "@/server/domain/design-mockup";
import {
  OBJECTION_ANSWERS,
  OBJECTION_DROP_REASONS,
  OBJECTION_LABELS,
  OBJECTION_SUBJECTS,
  REFUTATION_ANSWER_STOPS,
  REFUTATION_OUTCOMES,
  REFUTATION_REASONS,
} from "@/server/domain/design-refutation";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { EXTENSION_PROBLEMS } from "@/server/domain/extension-issue";
import {
  FLOW_PATTERN_NAMES,
  PATTERN_CHOOSERS,
} from "@/server/domain/flow-pattern";
import { GATE_DOCUMENT_NAMES } from "@/server/domain/gate-document";
import { BRIEF_KINDS } from "@/server/domain/input-brief";
import {
  INTERNAL_ERROR_SOURCES,
  isInternalErrorKind,
  OTHER_INTERNAL_ERROR,
} from "@/server/domain/internal-error";
import { INVESTIGATION_CONFIDENCES } from "@/server/domain/investigation";
import { ISSUE_LEFTOVER_STATES } from "@/server/domain/issue-leftover";
import {
  FINDING_OUTCOMES,
  MUST_DEPTH_KEYS,
  type PeriodOnlyMetric,
  PRE_PR_RESULT_KEYS,
} from "@/server/domain/metrics";
import {
  ASPECT_KEYS,
  AUDIT_ASPECT_KEYS,
} from "@/server/domain/metrics-aspects";
import {
  RECORDING_COVERAGES,
  STOP_REASON_KEYS,
} from "@/server/domain/metrics-failures";
import { GATE_REDO_ROUTES } from "@/server/domain/metrics-send-backs";
import { SERIES_STEPS } from "@/server/domain/metrics-series";
import { SPENDING_KEYS } from "@/server/domain/metrics-spending";
import { POST_MERGE_PROBLEMS } from "@/server/domain/post-merge";
import { LISTED_OMISSION_DECIDERS } from "@/server/domain/pr-omissions";
import {
  PRE_PR_REVIEW_FAILURE_REASONS,
  PRE_PR_REVIEW_FORCED_REASONS,
  PRE_PR_REVIEW_OUTCOMES,
  PRE_PR_REVIEW_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS,
} from "@/server/domain/pre-pr-review";
import {
  FINDING_DEPTHS,
  FINDING_LABELS,
  FINDING_VERDICTS,
  READ_ONLY_REASONS,
  REVIEW_MODES,
  REVIEW_OUTCOMES,
} from "@/server/domain/pull-request-review";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";
import { REVIEW_POST_STATES } from "@/server/domain/review-post";
import {
  CLOSE_REASONS,
  FAILURE_KINDS,
  PAUSE_REASONS,
  RUN_PHASES,
  RUN_RESULTS,
  STOP_RESUME_STATES,
} from "@/server/domain/run";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";
import {
  READINESS_AGENT_STATES,
  REPOSITORY_BLOCKERS,
} from "@/server/domain/work-item-readiness";

// MCP の入口がツールの結果として返す形。`tools/list` の `outputSchema` と、結果を作るときの検査に、同じ定義を使う。
// 結果は、ここに書いた項目だけを返す。ユースケースがタスクを足しても、ここに足すまでは、ツールの結果に出ない。
// リポジトリやエージェントが書いた文(失敗の詳細、拡張の名前、セッション)は、ここに持たない(docs/reference/mcp.md の「返さないもの」)。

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
  stopResume: z.enum(STOP_RESUME_STATES),
});

/** タスクの一覧の1行。 */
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
  // 実際に使うリポジトリ。決まらなければ null。終わったタスクは、決める読みをしないので、欄ごと持たない。
  repository: z.string().nullable().optional(),
  startBlocker: z.string().nullable(),
  // 開始日時。来るまで着手しない。待たないなら null。
  startAfter: isoTime.nullable(),
});

const configIssue = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("json") }),
  z.object({
    kind: z.literal("shape"),
    path: z.string(),
    problem: z.enum(REPO_CONFIG_PROBLEMS),
  }),
]);

// 拡張リポジトリの誤りは、種類だけを返す。悪いファイルのパスは、拡張リポジトリが決めた名前なので、返さない。
const extensionIssue = z.object({ problem: z.enum(EXTENSION_PROBLEMS) });

// 原因のタスクと、見つかった不具合へのリンク。ID と番号と状態だけを返す。タイトルは、そのリンク先のタスクを読めば、ほかのタスクと同じく返る。
const workItemLink = z.object({
  id: z.string(),
  number: z.int().positive(),
  status: z.enum(WORK_ITEM_STATUSES),
});

/** タスク1件の全体。 */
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
  // 開始日時。来るまで着手しない。待たないなら null。
  startAfter: isoTime.nullable(),
  // 「録画を残す」の入切。
  recording: z.boolean(),
  // 初期設定で、Docker を使う設定を書くか。
  docker: z.boolean(),
  configIssues: z
    .object({ items: z.array(configIssue), omitted: count })
    .nullable(),
  extensionIssues: z
    .object({ items: z.array(extensionIssue), omitted: count })
    .nullable(),
  canceledMidRun: z.boolean(),
  // 人が選んだパターン。選んでいなければ null(種別の既定のパターンを使う)。ファクトリーが決めた語だけで、文はない。この入口からパターンを選べるのは、作業の依頼を任せる間だけである(`add_work_item` と `update_work_item`)。
  pattern: z.enum(FLOW_PATTERN_NAMES).nullable(),
  // パターンを選んだもの。ファクトリーが決めた語(`human` か `factory`)だけで、文はない。選んだ理由の文(`patternReason`)は、エージェントが書いた文なので、返さない。
  patternChosenBy: z.enum(PATTERN_CHOOSERS).nullable(),
  // 不具合のタスクが結んだ、原因のタスク。結んでいなければ null。
  cause: workItemLink.nullable(),
  // このタスクを原因として結んだ不具合のタスク。古い順。
  defects: z.array(workItemLink),
  // 設計でサブタスクに分けた親の、人が承認した時刻と、足したサブタスクの番号(順番の順で、ごみ箱のサブタスクは除く)と、ごみ箱のサブタスクの数。指紋と、分ける案の文は返さない。分けていなければ null。
  // ごみ箱のサブタスクは引けないので、数だけを返す。サブタスクの本当の数と、親が自動では完了にならない理由を、呼ぶ側が読めるようにするため。
  split: z
    .object({
      approvedAt: isoTime,
      childNumbers: z.array(z.int().positive()),
      trashedChildCount: count,
    })
    .nullable(),
  // 設計で分けたサブタスクの、親の番号。分けたサブタスクでなければ null。
  parentNumber: z.int().positive().nullable(),
  // 始まっていない修正依頼があるか。依頼の文は、人が書いた文と GitHub のコメントを含むので、返さない。
  changeRequestQueued: z.boolean(),
  // 確認待ちのタスクの PR が、既定のブランチと衝突しているか。
  pullRequestConflicting: z.boolean(),
  // 省いた再レビューを頼めるか。
  rereviewRequestable: z.boolean(),
  // マージした PR の監査を頼めるか。
  auditRequestable: z.boolean(),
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
  // 実行が通った工程のパターン。ファクトリーが決めた値で、エージェントの文ではない。記録のない古い実行は null(種別の既定)。
  pattern: z.enum(FLOW_PATTERN_NAMES).nullable(),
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
  stopResume: z.enum(STOP_RESUME_STATES),
  // 実行の起動が使った claude の版。使った順で、重ねない。ファクトリーが `system/init` から読み、版の形を確かめた値で、エージェントの文ではない。
  claudeCodeVersions: z.array(z.string()),
  // 実行の起動で動いたモデルの完全な名前。使った順で、重ねない。ファクトリーが読み、受け付けたときと同じ形(`AGENT_NAME_PATTERN`)で確かめた値で、エージェントの文ではない。
  models: z.array(z.string().regex(AGENT_NAME_PATTERN)),
  // 頼んだモデルと違う系統のモデルだけが動いた起動が、1つでもあるか。分からない起動は数えない。
  modelMismatch: z.boolean(),
  closeReason: z.enum(CLOSE_REASONS).nullable(),
  prClosed: z.boolean(),
  originRunId: z.string().nullable(),
  // レビューの実行の、GitHub への投稿の状態を表す語だけ。投稿の理由、URL、読んだ場所の確かめは返さない。記録がなければ null。
  reviewPostState: z.enum(REVIEW_POST_STATES).nullable(),
  // PR 前のレビューの記録。結果の語と、理由の語と、印ごとの指摘の数と、指摘を直した結果の件数と、費用だけを返す。指摘と概要と、直した理由の文は、エージェントが書いた文なので、返さない。記録した順で、新しいものが最後。
  prePrReviews: z.array(
    z.object({
      outcome: z.enum(PRE_PR_REVIEW_OUTCOMES),
      reason: z.enum(PRE_PR_REVIEW_REASONS).nullable(),
      // 設定が切れていたのに、対象にした理由。設定が理由なら null。
      forcedReason: z.enum(PRE_PR_REVIEW_FORCED_REASONS).nullable(),
      costUsd: z.number(),
      // レビューした記録だけが持つ。それ以外は null。
      findingCounts: z
        .object({ must: count, nits: count, imo: count, q: count })
        .nullable(),
      // 指摘を直した結果の、件数だけ。直していない件数は、見送った指摘と、直せなかった指摘の合計。理由の文は返さない。直しの記録がなければ null。
      fixCounts: z
        .object({ fixed: count, unfixed: count, answered: count })
        .nullable(),
    }),
  ),
  // 要件の段階の要件があることと、その費用と時間だけを返す。要件の文(要約、受け入れ条件、守る条件、やらないこと、決まっていない点)は、エージェントがリポジトリを読んで書いた文なので、返さない。内容の指紋も返さない。要件のない実行は null。
  requirements: z
    .object({ costUsd: z.number(), activeMs: count, approved: z.boolean() })
    .nullable(),
  // 設計の段階の設計があることと、その費用と時間だけを返す。設計の文(要約、方針、承認の判断に使うこと、影響の範囲、節、ファイル、決まっていない点)は、エージェントがリポジトリを読んで書いた文なので、返さない。内容の指紋も返さない。設計のない実行は null。
  // 分ける案は、サブタスクに分ける案があるか(`proposed`)と、サブタスクの数だけを返す。サブタスクの題と説明と、分けない理由は、エージェントが書いた文なので、返さない。案の欄のない設計は null。
  design: z
    .object({
      costUsd: z.number(),
      activeMs: count,
      approved: z.boolean(),
      split: z.object({ proposed: z.boolean(), childCount: count }).nullable(),
      // 設計の反証。結果の語と、理由の語と、反論の件数と、費用と時間だけを返す。反論と答えと、受け取らなかった反論の見出しは、エージェントが書いた文なので、返さない。反証より前に書いた設計は null。
      refutation: z
        .object({
          outcome: z.enum(REFUTATION_OUTCOMES),
          reason: z.enum(REFUTATION_REASONS).nullable(),
          objectionCounts: z.object({ must: count, nits: count, imo: count }),
          answerCounts: z.object({
            fixed: count,
            declined: count,
            unanswered: count,
          }),
          // 反論があるのに、答えを得られなかった理由。
          answerStop: z.enum(REFUTATION_ANSWER_STOPS).nullable(),
          droppedCount: count,
          costUsd: z.number(),
          activeMs: count,
        })
        .nullable(),
    })
    .nullable(),
  // push した変更の大きさと、本体のコードの行数と、注意が必要な変更の種類ごとの数。パスは持たない。残していない実行は null。
  changeSummary: z
    .object({
      fileCount: count,
      addedLines: count,
      deletedLines: count,
      binaryFileCount: count,
      productionLines: count.nullable(),
      flags: z.array(z.object({ kind: z.enum(REVIEW_FLAG_KINDS), count })),
    })
    .nullable(),
  // PR 後のレビューを自動で頼んだ理由の鍵。ファクトリーが固定の決まりで決めた値である。理由の文は返さない。頼んでいない実行は null。
  autoReview: z
    .object({ reasons: z.array(z.enum(AUTO_REVIEW_REASONS)) })
    .nullable(),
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
    awaitingInputCount: count,
    gateReviewCount: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("decision_needed"),
    reason: z.enum(PAUSE_REASONS),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("input_needed"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("repeated_failure"),
    failureKind: z.enum(FAILURE_KINDS),
    stopped: z.boolean(),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("change_request_failed"),
    failureKind: z.enum(FAILURE_KINDS),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("change_request_answered"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("change_request_declined"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("comment_intake_paused"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("reply_held"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("pull_request_conflicting"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("pull_request_ci_failed"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
    cause: z.enum(CI_FAILURE_CAUSES).nullable(),
    reason: z.enum(CI_REPAIR_REASONS).nullable(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("investigation_reported"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  z.object({
    key: z.string(),
    kind: z.literal("review_reported"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
  }),
  // 元の Issue の変化は、本文の編集があったかと、新しいコメントの数だけを返す。本文もコメントの文も、書いた人も、サーバーは持たない。
  z.object({
    key: z.string(),
    kind: z.literal("issue_changed"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
    bodyEdited: z.boolean(),
    newComments: count,
  }),
  // マージの後の問題は、起きた問題だけを返す。CI のログは、サーバーは持たない。
  z.object({
    key: z.string(),
    kind: z.literal("post_merge_problem"),
    workItemId: z.string(),
    title: z.string(),
    workItemNumber: count,
    problem: z.enum(POST_MERGE_PROBLEMS),
  }),
  // 止まった点検は、登録の名前を返さない。リポジトリが書いた文であるため。理由の語は、`key` に入る。
  z.object({
    key: z.string(),
    kind: z.literal("scheduled_check_stopped"),
  }),
  // 内部エラーの急増は、始まった時刻だけを返す。場所と種類は、期間の数字(`internalErrorGroups`)で読む。
  z.object({
    key: z.string(),
    kind: z.literal("internal_error_surge"),
    startedAt: isoTime,
  }),
  // 登録したデバイスは、名前を返さない。デバイスの側が書いた文であるため。
  z.object({ key: z.string(), kind: z.literal("phone_registered") }),
]);

/** ファクトリーの今の状態。 */
export const factoryStatus = z.object({
  settings: z.object({ autoRun: z.boolean() }),
  login: z.object({ loggedIn: z.boolean(), expiresAt: isoTime.nullable() }),
  codexLogin: z.object({ state: z.enum(CODEX_LOGIN_STATES) }).nullable(),
  running: z.boolean(),
  inFlight: z.boolean(),
  hold: z.object({ until: isoTime }).nullable(),
  idleReason: z.string().nullable(),
  inReviewCount: count,
  pausedCount: count,
  awaitingInputCount: count,
  gateReviewCount: count,
  usageLimitEndsAt: isoTime.nullable(),
  attention: z.array(attention),
  version: z.object({
    commit: z.string().nullable(),
    tag: z.string().nullable(),
  }),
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

/** 終わっていないタスクの一覧。 */
export const workItemList = z.object({
  items: z.array(workItemSummary),
  doneCount: count,
  doneCountByProduct: z.record(z.string(), count),
});

/** 終わったタスクの一覧の1回分。`nextCursor` は、続きがあるときだけ持つ。 */
export const finishedList = z.object({
  items: z.array(workItemSummary),
  hasMore: z.boolean(),
  nextCursor: z.string().optional(),
});

/** 1件と、その実行の記録。 */
export const workItemWithRuns = z.object({
  item: workItemDetail,
  runs: z.array(runRecord),
});

const ratio = z.object({ numerator: count, denominator: count });

// 指摘の結果ごとの件数。鍵は domain の一覧から作る(`FINDING_OUTCOMES`)。結果を足したときに、この定義を直し忘れて、結果から落とさないため。
const findingOutcomeCounts = z.record(z.enum(FINDING_OUTCOMES), count);

// PR の数字の1区分。区分ごとと、期間の全体が、同じ決まりで数える。
const pullRequestGroup = z.object({
  pullRequestCount: count,
  mergedCount: count,
  mergedUntouched: ratio,
  laterDefects: ratio,
  humanChangeRequestTotal: count,
});

// レビューの数字の1区分。
const reviewGroup = z.object({
  count,
  costUsdPerReview: z.number().nullable(),
  findingTotal: count,
  findingReviewCount: count,
  withMust: ratio,
});

// 鍵は domain の一覧から作る。区分や種類を足したときに、この定義を直し忘れて、結果から落とさないため。
const changeBreakdown = z.object({
  pullRequests: z.object({
    bySize: z.record(z.enum(CHANGE_SIZE_KEYS), pullRequestGroup),
    byFlag: z.record(z.enum(CHANGE_FLAG_GROUP_KEYS), pullRequestGroup),
    byFlagKind: z.record(z.enum(REVIEW_FLAG_KINDS), pullRequestGroup),
  }),
  reviews: z.object({
    bySize: z.record(z.enum(CHANGE_SIZE_KEYS), reviewGroup),
  }),
});

// PR 前のレビューの数字。鍵は domain の一覧から作る。結果や理由を足したときに、この定義を直し忘れて、結果から落とさないため。
// 数字だけを返す。指摘の文と報告の概要は、エージェントが書いた文なので、持たない。
const prePrReviewMetrics = z.object({
  outcomeCounts: z.record(z.enum(PRE_PR_REVIEW_OUTCOMES), count),
  failureReasonCounts: z.record(z.enum(PRE_PR_REVIEW_FAILURE_REASONS), count),
  skipReasonCounts: z.record(z.enum(PRE_PR_REVIEW_SKIP_REASONS), count),
  costUsdPerReview: z.number().nullable(),
  findingCounts: z.record(z.enum(FINDING_LABELS), count),
  mustDepthCounts: z.record(z.enum(MUST_DEPTH_KEYS), count),
  findingTotal: count,
  withoutFindings: ratio,
  withMust: ratio,
  // PR を、PR を作った実行の、PR 前のレビューの結果で分けた数字。
  byResult: z.record(z.enum(PRE_PR_RESULT_KEYS), pullRequestGroup),
  // PR 前と PR 後のレビューの突き合わせ。4つの数の合計は `pairCount` と一致する。
  agreement: z.object({
    pairCount: count,
    bothMust: count,
    preOnlyMust: count,
    postOnlyMust: count,
    neitherMust: count,
  }),
});

// モデルごとの呼び出し。数と費用と起動の数と、モデルの名前だけを返す。
// モデルの名前は、エージェントの実行が送った値で、受け付けるときに、文字と長さを絞って残したものである。それでも、100文字までの語句は運べる。
// そのため、名前は、受け付けたときと同じ形(`AGENT_NAME_PATTERN`)で確かめ、ツールの説明で、データとして読ませる(`mcp.ts` の `AGENT_SENT`)。
// 実行の費用の数字(`costUsdPerMerge` など)とは別の出どころで、足し合わせない。
const modelCallMetrics = z.object({
  launches: count,
  launchesWithRecords: count,
  models: z.array(
    z.object({
      model: z.string().regex(AGENT_NAME_PATTERN).nullable(),
      requests: count,
      failures: count,
      costUsd: z.number().nullable(),
    }),
  ),
  // 行の上限を超えたモデルをまとめた行。まとめるものがなければ null。名前は持たない。
  others: z
    .object({
      models: count,
      requests: count,
      failures: count,
      costUsd: z.number().nullable(),
    })
    .nullable(),
});

// 差し戻しと修正依頼の、戻り方ごとの件数と、比べるための分母。鍵は domain の一覧から作る。
// 数だけを返す。人が書いたやり直しの注文と修正依頼の文と、修正の実行の答えの文は、持たない。
const sendBackMetrics = z.object({
  gateRedos: z.record(
    z.enum(GATE_REDO_ROUTES),
    z.object({ count, gateArrivals: count }),
  ),
  changeRequests: z.object({
    count,
    // 1つの依頼を、持つ種別のそれぞれに数えるので、合計は `count` と一致しない。
    byKind: z.record(z.enum(CHANGE_REQUEST_ENTRY_KINDS), count),
    pullRequests: count,
  }),
  pullRequestRedos: z.object({
    count,
    byCloseReason: z.record(z.enum([...CLOSE_REASONS, "unset"]), count),
    pullRequests: count,
  }),
});

// 観点ごとの、レビューと監査の数字。鍵は domain の一覧から作る。観点を足したときに、この定義を直し忘れて、結果から落とさないため。
// 数だけを返す。指摘の文は、エージェントが書いた文なので、持たない。
const aspectReviewCounts = z.record(
  z.enum(ASPECT_KEYS),
  z.object({ reviews: count, findings: count, must: count }),
);
const auditCoverageCounts = z.object({ pullRequests: count, findings: count });
const aspectMetrics = z.object({
  prePrReviews: aspectReviewCounts,
  reviews: aspectReviewCounts,
  dropped: z.object({ count, findings: z.record(z.enum(ASPECT_KEYS), count) }),
  audits: z.object({
    count,
    findings: z.record(z.enum(AUDIT_ASPECT_KEYS), count),
    coverage: z.record(
      z.enum(REVIEW_ASPECTS),
      z.object({
        asked: auditCoverageCounts.extend({ missed: count }),
        notAsked: auditCoverageCounts,
        unknown: auditCoverageCounts,
      }),
    ),
  }),
});

// 記録の揃い方を添えた件数。期間に記録がなければ、`count` は null。
const recordedCount = z.object({
  count: count.nullable(),
  recording: z.enum(RECORDING_COVERAGES),
  since: isoTime.nullable(),
});

// 作業の失敗か停止の、理由ごとの件数。鍵は domain の一覧から作る。失敗の詳細の文と、止まった実行を持つタスクの題は持たない。
const stopReasonMetrics = z.object({
  counts: z.record(z.enum(STOP_REASON_KEYS), count),
  awaitedInputCount: count,
});

// 内部エラーの、場所と種類ごとの件数。例外の文は、記録にも、ここにもない。
// 種類は、形(`isInternalErrorKind`)に合わないものを、返す前に「そのほか」にしてある(`mcp.ts` の `checkedMetrics`)。
const internalErrorGroups = z.object({
  rows: z.array(
    z.object({
      source: z.enum([...INTERNAL_ERROR_SOURCES, OTHER_INTERNAL_ERROR]),
      kind: z.string().refine(isInternalErrorKind),
      count,
    }),
  ),
  // 行の上限を超えた組を、まとめたもの。
  others: z.object({ kinds: count, count }).nullable(),
});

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
  mergedUntouched: ratio,
  mergedWithoutHumanCommits: ratio,
  postMergeCiFailures: ratio,
  laterDefects: ratio,
  humanCommitTotal: count,
  humanChangeRequestTotal: count,
  findingRevisionTotal: count,
  humanInputTotal: count,
  uncountedMergeCount: count,
  averageFixCount: z.number().nullable(),
  stoppedRuns: ratio,
  retryCount: count,
  medianMsToPullRequest: z.number().nullable(),
  medianMsInReview: z.number().nullable(),
  costUsdPerMerge: z.number().nullable(),
  activeMsPerMerge: z.number().nullable(),
  spending: z.object({
    totalUsd: z.number(),
    byWork: z.record(z.enum(SPENDING_KEYS), z.number()),
  }),
  reviews: z.object({
    count,
    executedCount: count,
    readOnlyCount: count,
    costUsdPerReview: z.number().nullable(),
    costUsdPerExecutedReview: z.number().nullable(),
    costUsdPerReadOnlyReview: z.number().nullable(),
    activeMsPerReview: z.number().nullable(),
    // 印の鍵は domain の一覧から作る(`FINDING_LABELS`)。印を足したときに、この定義を直し忘れて、結果から落とさないため。
    findingCounts: z.record(z.enum(FINDING_LABELS), count),
    mustDepthCounts: z.record(z.enum(MUST_DEPTH_KEYS), count),
    findingTotal: count,
    withoutFindings: ratio,
    withMust: ratio,
    // 元のタスクに渡した指摘のその後。結果の合計は、渡した件数と一致する。
    findingOutcomes: z.object({
      handedOffCount: count,
      counts: findingOutcomeCounts,
      countsByLabel: z.record(z.enum(FINDING_LABELS), findingOutcomeCounts),
    }),
  }),
  // 内部エラーと、予期しない停止。
  internalErrors: recordedCount,
  unexpectedStops: recordedCount,
  // 変更の要約の区分ごとの数字。区切りごとの数字には入らない(`seriesMetrics`)。
  byChange: changeBreakdown,
  // PR 前のレビューの数字。区切りごとの数字には入らない(`seriesMetrics`)。
  prePrReviews: prePrReviewMetrics,
  // モデルごとの呼び出し。区切りごとの数字には入らない(`seriesMetrics`)。
  modelCalls: modelCallMetrics,
  // 差し戻しと修正依頼。区切りごとの数字には入らない(`seriesMetrics`)。
  sendBacks: sendBackMetrics,
  // 観点ごとの、レビューと監査の数字。区切りごとの数字には入らない(`seriesMetrics`)。
  byAspect: aspectMetrics,
  // 作業の失敗か停止の理由。区切りごとの数字には入らない(`seriesMetrics`)。
  stopReasons: stopReasonMetrics,
  // 内部エラーの場所と種類。区切りごとの数字には入らない(`seriesMetrics`)。
  internalErrorGroups,
});

/** 区切りごとの数字。期間の数字(`metrics`)から、期間だけの欄(`PeriodOnlyMetric`)を除いたもの。 */
const seriesMetrics = metrics.omit({
  byChange: true,
  prePrReviews: true,
  modelCalls: true,
  sendBacks: true,
  byAspect: true,
  stopReasons: true,
  internalErrorGroups: true,
} satisfies Record<PeriodOnlyMetric, true>);

/**
 * 期間の数字を、連続する区切りに分けたもの。区切りの数字の形は、`seriesMetrics` にある。
 * 日付は JST で、両端を含む。古い順。
 */
export const metricsSeries = z.object({
  by: z.enum(SERIES_STEPS),
  buckets: z.array(
    z.object({
      since: z.string(),
      until: z.string(),
      metrics: seriesMetrics,
    }),
  ),
});

/**
 * 繰り返している失敗の報告。
 *
 * 持つのは、ID と、決まった値の種類と、時刻と、数と、claude の版だけである。版は、ファクトリーが形を確かめた値で、エージェントの文ではない。失敗の詳細、エージェントの文、タスクのタイトルは、持たない。
 * 失敗した検証の名前も持たない(リポジトリが書いた名前なので)。グループは、リポジトリと失敗の種類で分ける。
 */
export const repeatedFailures = z.object({
  threshold: count,
  groups: z.array(
    z.object({
      repository: z.string(),
      failureKind: z.enum(FAILURE_KINDS),
      runCount: count,
      workItemCount: count,
      lastFailedAt: isoTime,
      claudeCodeVersions: z.array(z.string()),
      evidence: z.array(
        z.object({
          workItemId: z.string(),
          runId: z.string(),
          attempt: count,
          startedAt: isoTime,
        }),
      ),
    }),
  ),
});

/** 足したタスクの ID と番号と状態。 */
export const addedItem = z.object({
  id: z.string(),
  number: z.int().positive(),
  status: z.enum(WORK_ITEM_STATUSES),
});

/**
 * 登録の前の確かめの答え。
 *
 * `product` と `repository` はファクトリーが決めた足りないもので、`blocker` が着手できない理由と同じ名前を持つ。
 * `description` はエージェントが挙げた足りない点で、`text` は信頼しない文である。
 */
export const readinessResult = z.object({
  items: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("product"),
        blocker: z.literal("no_product"),
      }),
      z.object({
        kind: z.literal("repository"),
        blocker: z.enum(REPOSITORY_BLOCKERS),
      }),
      z.object({ kind: z.literal("description"), text: z.string() }),
    ]),
  ),
  agent: z.enum(READINESS_AGENT_STATES),
  ready: z.boolean(),
});

/** 足した監査のタスクの ID と番号。 */
export const auditAdded = z.object({
  id: z.string(),
  number: z.int().positive(),
});

/** 操作を受け付けたこと。 */
export const acknowledged = z.object({ ok: z.literal(true) });

/** 自動進行の今の状態。 */
export const autoRunState = z.object({ autoRun: z.boolean() });

// 読み込み1種類の様子。時刻は ISO の文字列で、まだ読み終えていなければ null。
// 入切(`enabled`)は出さない。ファクトリーの状態と同じに、自動進行のほかの設定を返さないため。
const githubIntakeRead = z.object({
  reading: z.boolean(),
  held: z.boolean(),
  lastReadAt: z.string().nullable(),
  failed: z.boolean(),
  failures: z.array(
    z.union([
      z.object({
        target: z.enum(["repository", "product"]),
        name: z.string(),
        reason: z.enum(INTAKE_FAILURE_REASONS),
      }),
      z.object({
        target: z.literal("round"),
        reason: z.literal("unexpected_error"),
      }),
    ]),
  ),
});

/** ラベルを付けた Issue と PR の読み込みの様子。HTTP の API の `POST /github-intake` の答えから、入切を除いた形である。 */
export const githubIntakeState = z.object({
  issues: githubIntakeRead,
  pullRequests: githubIntakeRead,
});

// 読み取り専用の配列と項目も受ける。ユースケースの結果は、読み取り専用の型で持つ。
/** 結果の値は、読むだけで使うので、配列も読み取り専用で受ける。 */
export type DeepReadonly<T> = T extends readonly (infer Item)[]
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

const texts = z.array(z.string());

// 画面のモックアップを作った結果の名前。domain の `MockupSummary` と同じ値で、足りなければ型の検査が落ちる。
const MOCKUP_OUTCOMES = [
  "drawn",
  "not_needed",
  "failed",
  "skipped",
] as const satisfies readonly MockupSummary["outcome"][];

/** 確認を待つ文書に、頼めるやり直しの種類。 */
export const REDO_KINDS = ["requirements", "design", "mockup"] as const;

// 確認を待つ要件。エージェントが書いた文。
const requirementsDocument = z.object({
  summary: z.string(),
  acceptanceCriteria: texts,
  constraints: texts,
  outOfScope: texts,
  openQuestions: texts,
});

const objectionEvidence = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("code"),
    path: z.string(),
    line: count.nullable(),
  }),
  z.object({ kind: z.enum(["criterion", "constraint"]), number: count }),
]);

// 設計の反証の、反論と答え。反論したエージェントと、設計のエージェントが書いた文。
const refutationDocument = z.object({
  outcome: z.enum(REFUTATION_OUTCOMES),
  reason: z.enum(REFUTATION_REASONS).nullable(),
  objections: z.array(
    z.object({
      label: z.enum(OBJECTION_LABELS),
      about: z.enum(OBJECTION_SUBJECTS),
      title: z.string(),
      body: z.string(),
      evidence: z.array(objectionEvidence),
      answer: z
        .object({ status: z.enum(OBJECTION_ANSWERS), reason: z.string() })
        .nullable(),
    }),
  ),
  dropped: z.array(
    z.object({
      label: z.enum(OBJECTION_LABELS),
      title: z.string(),
      reason: z.enum(OBJECTION_DROP_REASONS),
    }),
  ),
  answerStop: z.enum(REFUTATION_ANSWER_STOPS).nullable(),
});

// 確認を待つ設計。エージェントが書いた文。
const designDocument = z.object({
  summary: z.string(),
  approach: z.string(),
  files: texts,
  openQuestions: texts,
  // 影響の範囲と節。記録する前の設計は null と空である。
  impact: z.string().nullable(),
  sections: z.array(
    z.object({ kind: z.enum(DESIGN_SECTION_KINDS), text: z.string() }),
  ),
  decision: z
    .object({
      irreversible: texts,
      personSteps: z.array(
        z.object({ at: z.enum(TURN_TIMINGS), text: z.string() }),
      ),
      notDoing: texts,
      alternatives: z.array(
        z.object({ option: z.string(), reason: z.string() }),
      ),
    })
    .nullable(),
  split: z
    .object({
      children: z.array(
        z.object({
          order: count,
          title: z.string(),
          description: z.string(),
          criteria: z.array(count),
          dependsOn: z.array(count),
        }),
      ),
      noSplitReason: z.string(),
    })
    .nullable(),
  refutation: refutationDocument.nullable(),
});

const gateQuestion = z.object({
  number: count,
  text: z.string(),
  options: texts,
  // 勧める選択肢の番号。1から数える。
  recommended: count.nullable(),
  reason: z.string(),
  // この問いに答える意味がある場合。
  when: z.object({ question: count, option: count }).nullable(),
  // 選ぶと、設計の書き直しが要る選択肢の番号。
  needsRedo: z.array(count),
});

export const waitingDocument = z.object({
  document: z.enum(GATE_DOCUMENT_NAMES),
  runId: z.string(),
  digest: z.string(),
  // 設計と一緒に承認する要件の指紋。一緒に承認する要件がなければ null。
  requirementsDigest: z.string().nullable(),
  // 問いの並びの版の印。問いがなければ null。
  questionsDigest: z.string().nullable(),
  requirements: requirementsDocument.nullable(),
  design: designDocument.nullable(),
  questions: z.array(gateQuestion),
  // 画面のモックアップ。画面を変えない設計と、要件の確認では null。
  mockup: z
    .object({
      outcome: z.enum(MOCKUP_OUTCOMES),
      reason: z.string().nullable(),
    })
    .nullable(),
  redoable: z.array(z.enum(REDO_KINDS)),
});

export const designMockup = z.object({
  runId: z.string(),
  // この HTML の版の印。承認のときに渡す。
  mockup: z.string(),
  assumptions: texts,
  html: z.string(),
});

// 承認したもの。設計の確認で要件も一緒に承認すると、`requirements_and_design` である。
const APPROVED_DOCUMENTS = [
  "requirements",
  "design",
  "requirements_and_design",
] as const;

/** 承認したもの(`approve_document` の結果の `approved`)。 */
export type ApprovedDocuments = (typeof APPROVED_DOCUMENTS)[number];

export const gateApproved = z.object({
  ok: z.literal(true),
  approved: z.enum(APPROVED_DOCUMENTS),
  // 前の呼び出しか、ほかの入口で、読んだ版がもう承認されていた。何も送っていない。
  alreadyApproved: z.boolean(),
  splitChildren: count,
  // 承認と一緒に送った答え。
  answers: z.array(z.object({ question: count, answer: z.string() })),
  // 答えずに承認した問いの番号。
  unanswered: z.array(count),
});

export const gateSentBack = z.object({
  ok: z.literal(true),
  redone: z.enum(REDO_KINDS),
});

// 確認を待つ調査の報告。エージェントが書いた文。
const investigationDocument = z.object({
  overview: z.string().nullable(),
  conclusion: z.string(),
  confidence: z.enum(INVESTIGATION_CONFIDENCES).nullable(),
  confidenceReason: z.string().nullable(),
  findings: z.array(
    z.object({ title: z.string(), body: z.string(), references: texts }),
  ),
  scope: texts,
  unverified: texts,
  nextSteps: texts,
  unstructured: z.boolean(),
  truncated: z.boolean(),
});

// 確認を待つレビューの報告。指摘と概要は、エージェントが書いた文。
const reviewDocument = z.object({
  outcome: z.enum(REVIEW_OUTCOMES),
  stopReason: z.string().nullable(),
  summary: z.string(),
  findings: z.array(
    z.object({
      path: z.string().nullable(),
      line: count.nullable(),
      label: z.enum(FINDING_LABELS),
      depth: z.enum(FINDING_DEPTHS).nullable(),
      aspect: z.enum(REVIEW_ASPECTS).nullable(),
      title: z.string(),
      body: z.string(),
      checked: texts,
    }),
  ),
  unverified: texts,
  checked: texts,
  ciFailed: z.boolean(),
  aspects: z.array(z.enum(REVIEW_ASPECTS)).nullable(),
  headSha: z.string(),
  mode: z.enum(REVIEW_MODES),
  readOnlyReason: z.enum(READ_ONLY_REASONS).optional(),
  executed: z.boolean(),
  ranPrCode: z.boolean().nullable(),
  previous: z
    .object({
      reviewId: z.string(),
      verdicts: z.array(
        z.object({ index: count, verdict: z.enum(FINDING_VERDICTS) }),
      ),
    })
    .nullable(),
  unstructured: z.boolean(),
  truncated: z.boolean(),
});

/** 確認を待つ結果の種類。マージの後は、マージのコミットの CI の問題で、実装のタスクを人が完了にできる状態である。 */
const RESULT_KINDS = ["investigation", "review", "post_merge"] as const;

/** 確認を待つ結果の中身。指紋(`digest`)は、この形の JSON から作る。 */
export const resultContent = z.object({
  runId: z.string(),
  kind: z.enum(RESULT_KINDS),
  // 種類が `investigation` のときだけ持つ。
  investigation: investigationDocument.nullable(),
  // 種類が `review` のときだけ持つ。
  review: reviewDocument.nullable(),
  // 種類が `post_merge` のときの、問題の名前と、マージした PR の番号。
  problem: z.enum(POST_MERGE_PROBLEMS).nullable(),
  prNumber: count.nullable(),
});

// 止まったときに、ファクトリーが確かめた事実。検証の名前とパスは、リポジトリが書いた文。
// 金額の上限(`budgetUsd`)と直せる回数(`fixLimit`)は、設定の値なので返さない。上限で止まったことは、`budgetLow` と `fixNotStarted` で分かる。
const stopFacts = z.object({
  failedCheck: z.string().nullable(),
  fixCount: count,
  activeMs: z.number(),
  costUsd: z.number(),
  budgetLow: z.boolean(),
  fixNotStarted: z.boolean(),
  headSha: z.string().nullable(),
  changes: z
    .object({
      files: count,
      additions: count,
      deletions: count,
      paths: texts,
      omitted: count,
    })
    .nullable(),
  uncommitted: z.object({ paths: texts, omitted: count }).nullable(),
  reviewFlags: z
    .array(
      z.object({
        reason: z.string(),
        paths: texts,
        omitted: count.optional(),
      }),
    )
    .nullable(),
});

/** 答えていない入力待ちの中身。指紋(`digest`)は、この形の JSON から作る。 */
export const inputContent = z.object({
  inputRequestId: z.string(),
  stopKind: z.enum(BRIEF_KINDS).nullable(),
  failureKind: z.enum(FAILURE_KINDS),
  agentMessage: z.string().nullable(),
  agentMessageTruncated: z.boolean(),
  facts: stopFacts.nullable(),
  // 事実が保存されているのに、読み戻せなかったか。真のとき、`facts` は null である。
  factsUnreadable: z.boolean(),
  askedAt: z.string(),
  completable: z.boolean(),
});

/** 判断を待つもの。待っていない欄は null である。 */
export const waitingResult = z.object({
  result: resultContent.extend({ digest: z.string() }).nullable(),
  input: inputContent.extend({ digest: z.string() }).nullable(),
  issueChanges: z
    .object({
      latestAt: z.string(),
      bodyEditedAt: z.string().nullable(),
      newComments: count,
      repository: z.string(),
      number: count,
    })
    .nullable(),
});

/** 残っている元の Issue の、読んで判断する中身。指紋(`digest`)は、この形の JSON から作る。部分と理由は、エージェントが書いた文。 */
export const leftoverContent = z.object({
  issue: z.object({ repository: z.string(), number: count }),
  pullRequestUrl: z.string().nullable(),
  // PR の本文の節を読めなかったときは null。部分がないことは、空の並びで表す。
  omissions: z
    .array(
      z.object({
        part: z.string(),
        reason: z.string().nullable(),
        decidedBy: z.enum(LISTED_OMISSION_DECIDERS),
      }),
    )
    .nullable(),
});

/** マージの後に残っている元の Issue の一覧。タスクの題は返さない。 */
export const leftoverIssueList = z.object({
  items: z.array(
    leftoverContent.extend({
      id: z.string(),
      number: z.int().positive(),
      productId: z.string().nullable(),
      mergedAt: isoTime,
      state: z.enum(ISSUE_LEFTOVER_STATES),
      closable: z.boolean(),
      digest: z.string(),
    }),
  ),
});

/** CI のファイルの変更の、読んで判断する中身。指紋(`digest`)は、この形の JSON から作る。パスと差分は、エージェントが書いた文。 */
export const workflowChangesContent = z.object({
  runId: z.string(),
  head: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      change: z.enum(CI_FILE_CHANGES),
      kind: z.enum(CI_FILE_KINDS),
      modeChange: z
        .object({ before: z.string(), after: z.string() })
        .nullable(),
      added: count.nullable(),
      deleted: count.nullable(),
      diff: z.string().nullable(),
      hiddenCharacters: count,
      unread: z.enum(WORKFLOW_UNREAD_REASONS).nullable(),
    }),
  ),
  omitted: count,
  approvable: z.boolean(),
});

/** 承認を待つ、CI のファイルの変更。 */
export const waitingWorkflowChanges = workflowChangesContent.extend({
  digest: z.string(),
});
