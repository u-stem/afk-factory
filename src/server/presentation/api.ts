import { STATUS_CODES } from "node:http";

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { z } from "zod";

import type { AcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import type { AddProduct } from "@/server/application/add-product";
import type { AddRepository } from "@/server/application/add-repository";
import type { AddWorkItem } from "@/server/application/add-work-item";
import type { ApproveGateDocument } from "@/server/application/approve-gate-document";
import type { ApprovePush } from "@/server/application/approve-push";
import type { CancelWorkItem } from "@/server/application/cancel-work-item";
import type { CheckWorkItemReadiness } from "@/server/application/check-work-item-readiness";
import type { ClearProductExtension } from "@/server/application/clear-product-extension";
import type { CloseAndCancelWorkItem } from "@/server/application/close-and-cancel-work-item";
import type { CloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import type { CompleteNoChange } from "@/server/application/complete-no-change";
import type { ConfirmWorkItem } from "@/server/application/confirm-work-item";
import type { ContinueWorkItem } from "@/server/application/continue-work-item";
import type { CreateExtensionRepository } from "@/server/application/create-extension-repository";
import type { DeleteProduct } from "@/server/application/delete-product";
import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { GetAuditProposals } from "@/server/application/get-audit-proposals";
import type { GetFactory } from "@/server/application/get-factory";
import type { GetMetrics } from "@/server/application/get-metrics";
import type { GetMetricsSeries } from "@/server/application/get-metrics-series";
import type {
  GetProduct,
  ProductDetail,
} from "@/server/application/get-product";
import type { GetRepeatedFailures } from "@/server/application/get-repeated-failures";
import type {
  GetWorkItem,
  WorkItemDetail,
} from "@/server/application/get-work-item";
import type { HoldWorkItem } from "@/server/application/hold-work-item";
import type { ListCiFiles } from "@/server/application/list-ci-files";
import type { ListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import type { ListProducts } from "@/server/application/list-products";
import {
  CANDIDATE_PURPOSES,
  type ListRepositoryCandidates,
} from "@/server/application/list-repository-candidates";
import type { ListRepositorySetups } from "@/server/application/list-repository-setups";
import type { ListedRun, ListRuns } from "@/server/application/list-runs";
import type { ListSettingChanges } from "@/server/application/list-setting-changes";
import type {
  ListedWorkItem,
  ListWorkItems,
} from "@/server/application/list-work-items";
import type { MoveWorkItem } from "@/server/application/move-work-item";
import type { PauseWorkItem } from "@/server/application/pause-work-item";
import { autoResumeAtMs } from "@/server/application/paused-runs";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { CachedCandidates } from "@/server/application/ports/repository-candidate-cache";
import type { Run } from "@/server/application/ports/run-repository";
import type { ReadCiFile } from "@/server/application/read-ci-file";
import type { ReadWorkLog } from "@/server/application/read-work-log";
import type { RecheckProductExtension } from "@/server/application/recheck-product-extension";
import type { RecheckRepository } from "@/server/application/recheck-repository";
import type { RecordCloseReason } from "@/server/application/record-close-reason";
import type { RedoGateDocument } from "@/server/application/redo-gate-document";
import type { ReleaseWorkItem } from "@/server/application/release-work-item";
import type { RemoveRepository } from "@/server/application/remove-repository";
import type { RenameProduct } from "@/server/application/rename-product";
import type { RequestChanges } from "@/server/application/request-changes";
import type { RequestConflictResolution } from "@/server/application/request-conflict-resolution";
import type { RequestReviewPost } from "@/server/application/request-review-post";
import type { RestoreProduct } from "@/server/application/restore-product";
import type { RestoreRepository } from "@/server/application/restore-repository";
import type { RestoreWorkItem } from "@/server/application/restore-work-item";
import type { ResumeWorkItem } from "@/server/application/resume-work-item";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { SetAuditProposalTreatment } from "@/server/application/set-audit-proposal-treatment";
import type { SetProductExtension } from "@/server/application/set-product-extension";
import type { SetProductIssueLabel } from "@/server/application/set-product-issue-label";
import type { UncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { UpdateFactorySettings } from "@/server/application/update-factory-settings";
import type { UpdateWorkItem } from "@/server/application/update-work-item";
import type { WithdrawChangeRequest } from "@/server/application/withdraw-change-request";
import { AUDIT_PROPOSAL_TREATMENTS } from "@/server/domain/audit-proposal";
import {
  type ChangeRequestEntry,
  entryLocation,
  findingLocation,
} from "@/server/domain/change-request";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  EXTENSION_RECORD_KINDS,
  EXTENSION_STAGES,
  type MergedExtensions,
} from "@/server/domain/extension";
import type { ExtensionRepositoryFieldError } from "@/server/domain/extension-repository";
import type {
  FixRereviewOutcome,
  FixRereviewWaitReason,
} from "@/server/domain/finding-fix-rereview";
import { documentApproved } from "@/server/domain/gate-document";
import type { ReplyPost, ThreadResolve } from "@/server/domain/github-reply";
import {
  ISSUE_LABEL_SUFFIX,
  type ProductIssueLabelFieldError,
} from "@/server/domain/issue-label";
import {
  SERIES_STEPS,
  type SplitFailure,
} from "@/server/domain/metrics-series";
import { MAX_POST_ATTEMPTS } from "@/server/domain/post-attempt";
import type { ProductFieldError } from "@/server/domain/product";
import {
  readsVerdict,
  REREVIEW_LIMIT,
  rereviewsLeft,
} from "@/server/domain/pull-request-review";
import type {
  ExtensionFieldError,
  RepositoryFieldError,
} from "@/server/domain/repository";
import { isFullName } from "@/server/domain/repository-name";
import { reviewFlagReason } from "@/server/domain/review-flags";
import { isFinalReviewPost } from "@/server/domain/review-post";
import {
  type RiskAssessment,
  riskReasonLabel,
} from "@/server/domain/risk-tier";
import { CLOSE_REASONS } from "@/server/domain/run";
import { CLAUDE_CODE_VERSION_PATTERN } from "@/server/domain/run-launch";
import type { UsageWindow } from "@/server/domain/usage-window";
import type { FieldError } from "@/server/domain/validation";
import type { WorkItemLink } from "@/server/domain/work-item";
import {
  isReady,
  type WorkItemReadiness,
} from "@/server/domain/work-item-readiness";
import { toAuditProposalsResponse } from "@/server/presentation/audit-proposals-response";
import { type ConflictReason } from "@/server/presentation/conflict-reasons";
import { entityId } from "@/server/presentation/entity-id";
import {
  JST_DAY_PATTERN,
  jstPeriod,
  parseJstDay,
} from "@/server/presentation/jst-date";
import { toRepeatedFailuresResponse } from "@/server/presentation/repeated-failures-response";
import { requestGuard } from "@/server/presentation/request-guard";
import {
  LIST_DEFAULT_LIMIT,
  LIST_MAX_LIMIT,
} from "@/server/presentation/request-limits";
import { toSettingChangesResponse } from "@/server/presentation/setting-changes-response";

/** API が呼ぶユースケース。`main.ts` が組み立てて渡す。 */
export type ApiUseCases = {
  readonly addWorkItem: AddWorkItem;
  readonly checkWorkItemReadiness: CheckWorkItemReadiness;
  readonly listWorkItems: ListWorkItems;
  readonly listFinishedWorkItems: ListFinishedWorkItems;
  readonly getWorkItem: GetWorkItem;
  readonly updateWorkItem: UpdateWorkItem;
  readonly deleteWorkItem: DeleteWorkItem;
  readonly restoreWorkItem: RestoreWorkItem;
  readonly moveWorkItem: MoveWorkItem;
  readonly addProduct: AddProduct;
  readonly listProducts: ListProducts;
  readonly listRepositorySetups: ListRepositorySetups;
  readonly getProduct: GetProduct;
  readonly renameProduct: RenameProduct;
  readonly setProductIssueLabel: SetProductIssueLabel;
  readonly deleteProduct: DeleteProduct;
  readonly restoreProduct: RestoreProduct;
  readonly addRepository: AddRepository;
  readonly removeRepository: RemoveRepository;
  readonly restoreRepository: RestoreRepository;
  readonly setProductExtension: SetProductExtension;
  readonly createExtensionRepository: CreateExtensionRepository;
  readonly clearProductExtension: ClearProductExtension;
  readonly recheckProductExtension: RecheckProductExtension;
  readonly recheckRepository: RecheckRepository;
  readonly listRepositoryCandidates: ListRepositoryCandidates;
  readonly getFactory: GetFactory;
  readonly getMetrics: GetMetrics;
  readonly getMetricsSeries: GetMetricsSeries;
  readonly getRepeatedFailures: GetRepeatedFailures;
  readonly getAuditProposals: GetAuditProposals;
  readonly setAuditProposalTreatment: SetAuditProposalTreatment;
  readonly listSettingChanges: ListSettingChanges;
  readonly updateFactorySettings: UpdateFactorySettings;
  readonly listRuns: ListRuns;
  readonly retryWorkItem: RetryWorkItem;
  readonly closeAndRetryWorkItem: CloseAndRetryWorkItem;
  readonly closeAndCancelWorkItem: CloseAndCancelWorkItem;
  readonly confirmWorkItem: ConfirmWorkItem;
  readonly requestReviewPost: RequestReviewPost;
  readonly acknowledgeIssueChanges: AcknowledgeIssueChanges;
  readonly continueWorkItem: ContinueWorkItem;
  readonly completeNoChange: CompleteNoChange;
  readonly pauseWorkItem: PauseWorkItem;
  readonly holdWorkItem: HoldWorkItem;
  readonly releaseWorkItem: ReleaseWorkItem;
  readonly resumeWorkItem: ResumeWorkItem;
  readonly cancelWorkItem: CancelWorkItem;
  readonly uncancelWorkItem: UncancelWorkItem;
  readonly listCiFiles: ListCiFiles;
  readonly readCiFile: ReadCiFile;
  readonly readWorkLog: ReadWorkLog;
  readonly approvePush: ApprovePush;
  readonly approveGateDocument: ApproveGateDocument;
  readonly redoGateDocument: RedoGateDocument;
  readonly recordCloseReason: RecordCloseReason;
  readonly requestChanges: RequestChanges;
  readonly requestConflictResolution: RequestConflictResolution;
  readonly withdrawChangeRequest: WithdrawChangeRequest;
};

// zod が見つけた形の違い。どの欄の決まりにも当たらないので、どの経路でも同じ形にする。
type InvalidType = { readonly field: string; readonly code: "invalid_type" };

// 400 の本文の1件。業務の決まりのエラーに、形の違いを足したもの。
// 経路ごとに決まりのエラーの型を分ける。クライアントが、届かないコードの分岐を書かずに済むようにするため。
type ApiFieldError = FieldError | InvalidType;
type ApiProductFieldError = ProductFieldError | InvalidType;
type ApiProductIssueLabelFieldError = ProductIssueLabelFieldError | InvalidType;
type ApiRepositoryFieldError = RepositoryFieldError | InvalidType;
type ApiExtensionFieldError = ExtensionFieldError | InvalidType;
type ApiExtensionRepositoryFieldError =
  ExtensionRepositoryFieldError | InvalidType;

const NOT_FOUND = { error: "Not Found" } as const;

// 並べ替えで直前に置く項目がないか消してあるときと、今の状態ではできない操作(やり直す、一時停止、再開など)のとき。画面が古くなっていることを表す。
// `reason` は、ユースケースが返した理由の名前である。MCP の入口の失敗(`reason`)と同じ名前を返し、CLI が文を選ぶのに使う。
// 理由の名前は `CONFLICT_REASONS` に決めてある。型は、名前の和集合に広げる。操作ごとの理由の型を残すと、CLI が操作を値で選んで呼ぶ経路(`act`)で、応答の型が合わなくなるため。
function conflict(reason: ConflictReason) {
  return { error: "Conflict", reason } as const;
}

// 使う項目があってリポジトリを外さないときの答え。`code` を文字列の型に広げないため、`as const` にする。
const REPOSITORY_IN_USE = { code: "in_use" } as const;

// 拡張リポジトリの結び直しと外す操作が、前提とぶつかったときの答え。`code` を文字列の型に広げないため、`as const` にする。
const EXTENSION_OCCUPIED = { code: "extension_occupied" } as const;
const EXTENSION_CHANGED = { code: "extension_changed" } as const;

// 例外のメッセージ、SQL、入力の中身は含めない。
const INTERNAL_SERVER_ERROR = { error: "Internal Server Error" } as const;

// 1つのファイルの中身が、返す上限を超えたとき。
const CONTENT_TOO_LARGE = { error: "Content Too Large" } as const;

// 標準の状態の文言にない状態に付ける本文。
const FALLBACK_MESSAGE = "Request Failed";

// 形だけを見る。文字数などの決まりは domain が見る。
// プロダクトは、省くと未定(null)にする。生きているかは domain が見る。
// リポジトリは正式な表記(owner/name)で送り、省くと選ばない(null)にする。プロダクトにあるかは domain が見る。
const addWorkItemBody = z.object({
  title: z.string(),
  kind: z.string(),
  description: z.string().default(""),
  productId: entityId.nullable().default(null),
  repository: z.string().nullable().default(null),
});

// API の追加の本文。`addWorkItemBody` に、画面以外の入口(CLI)が使う2つを足す。MCP の入口は、この定義を使わず、ツールの入力を自分で決める。
// `source` は入口の名乗りで、`cli` だけを受ける。省くと画面(`ui`)にする。`mcp` は名乗れない。
// 名乗りは自己申告で、検査しない。HTTP の API には、呼んだものを見分ける手段がないため(docs/guide/safety.md)。
// `hold` を真にすると、保留で作る。作ってから保留にする間に、自動の着手が始めないようにするため。省くと待機中にする。
// `causedBy` は、原因の項目の ID で、省くか null なら結ばない。結べるかは domain が見る。足す前の確かめ(`addWorkItemBody`)には持たせない。確かめは、原因の項目を使わないため。
// `pattern` は、人が選ぶパターンで、省くか null なら種別の既定のパターンを使う。選べるかは domain が見る。MCP の入口は、パターンを選ばせない。
const addWorkItemApiBody = addWorkItemBody.extend({
  source: z.literal("cli").optional(),
  hold: z.boolean().optional(),
  causedBy: entityId.nullable().optional(),
  pattern: z.string().nullable().optional(),
});

// 送った項目だけを変える。省いた項目は変えない。プロダクトの null は「未定にする」で、省くのとは違う。
// リポジトリの null は「選ばない」で、省くと今の値を残す。ただし、省いてプロダクトを変えると外れる(domain が決める)。
// 追加の定義と分けるのは、追加は説明を省くと空文字にするため。共有すると、説明が黙って消える。
// 原因の項目(`causedBy`)の null は「結びを外す」で、省くと今の値を残す。種別を不具合から変えるときは、null で外す。
// 全項目の定義は、MCP の入口と共有する(`updateWorkItemBody`)。パターン(`pattern`)は、画面と CLI の入口だけが持つので、`updateWorkItemApiBody` が足す。
const updateWorkItemFields = {
  title: z.string().optional(),
  kind: z.string().optional(),
  description: z.string().optional(),
  productId: entityId.nullable().optional(),
  repository: z.string().nullable().optional(),
  causedBy: entityId.nullable().optional(),
};

export const updateWorkItemBody = z.object(updateWorkItemFields).refine(
  (body) =>
    body.title !== undefined ||
    body.kind !== undefined ||
    body.description !== undefined ||
    body.productId !== undefined ||
    body.repository !== undefined ||
    body.causedBy !== undefined,
  // 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
  // 文は MCP の入口が、そのまま誤りとして返す。
  {
    path: [],
    message:
      "at least one of title, kind, description, productId, repository, causedBy is required",
  },
);

// API の変更の本文。`updateWorkItemBody` に、画面と CLI の入口が使うパターンを足す。パターンの null は「種別の既定に戻す」で、省くと今の値を残す。
const updateWorkItemApiBody = z
  .object({
    ...updateWorkItemFields,
    pattern: z.string().nullable().optional(),
  })
  .refine(
    (body) =>
      body.pattern !== undefined || updateWorkItemBody.safeParse(body).success,
    {
      path: [],
      message:
        "at least one of title, kind, description, productId, repository, causedBy, pattern is required",
    },
  );

const idPath = z.object({ id: entityId });

// 監査の改善の案の番号。1 から振る通し番号で、10 進の数字だけを受ける。桁は、数として正確に読める範囲に収める。
const auditProposalPath = z.object({
  number: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
});

// 改善の案の扱いを選ぶ本文。余計な項目を持つ本文は断る。
const auditProposalTreatmentBody = z.strictObject({
  treatment: z.enum(AUDIT_PROPOSAL_TREATMENTS),
});

const runPath = z.object({ id: entityId, runId: entityId });

// 画面が見せたコミット。SHA-1 か SHA-256 の16進だけを受ける。
const commitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// 中身を読むファイルと、画面が見せたコミット。
const ciFileQuery = z.object({ path: z.string().min(1), head: commitSha });

// 「承認して進める」の本文。画面が見せたコミットを送る。余計な項目を持つ本文は断る。
const pushApprovalBody = z.strictObject({ head: commitSha });

// 「この要件で進める」「この設計で進める」の本文。画面が見せた文書の指紋(SHA-256 の16進)を送る。余計な項目を持つ本文は断る。
const gateApprovalBody = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});

// 「要件をやり直す」「設計をやり直す」の本文。画面が見せた文書の指紋と、人の注文を送る。注文は、形だけを見る。空か、上限を超えるかは domain が見る。余計な項目を持つ本文は断る。
const gateRedoBody = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  note: z.string(),
});

// 修正依頼の本文。形だけを見る。空か、上限を超えるかは domain が見る。余計な項目を持つ本文は断る。
const changeRequestBody = z.strictObject({ content: z.string() });

// 「PR を閉じてやり直す」と「PR を閉じて中止にする」の本文。余計な項目を持つ本文は断る。
// 閉じた理由は必須で、値は domain の一覧から作る。
// `prNumber` は、人が確かめた PR の番号で、必須である。今の PR と違えば、サーバーは GitHub に触れずに断る。
const closePullRequestBody = z.strictObject({
  reason: z.enum(CLOSE_REASONS),
  prNumber: z.number().int().positive(),
});

// 「完了にする」の本文。人が見た結果の実行の ID は必須である。最新の実行と違えば、サーバーは断る。余計な項目を持つ本文は断る。
const confirmBody = z.strictObject({ runId: entityId });
// 人が読んだ結果の実行。投稿の頼みも、完了と同じく、読んでいない新しい結果に効かせない。
const reviewPostBody = z.strictObject({ runId: entityId });

// 「確認済みにする」の本文。人が見た変化のいちばん新しい時刻(詳細の `issue.changes.latestAt`)は必須である。
// 画面を開いた後に見つけた変化を、見ないまま消さないため、サーバーは、これより新しい変化を残す。余計な項目を持つ本文は断る。
const acknowledgeIssueChangesBody = z.strictObject({
  latestAt: z.iso.datetime(),
});

// 「続ける」の本文。画面が見せた止まりの ID は必須で、今の止まりと違えば、サーバーは断る。余計な項目を持つ本文は断る。
// 補足は、省けない文字列である。補足なしで続けるときは、空の文字列を送る。空白だけの文も、補足なしとして扱う。上限は domain が見る。
const continueBody = z.strictObject({
  inputRequestId: entityId,
  note: z.string(),
});

// 「変更不要で完了にする」の本文。画面が見せた止まりの ID は必須で、今の止まりと違えば、サーバーは断る。余計な項目を持つ本文は断る。
// `closeIssue` は、元の Issue も閉じるか。必須の真偽である。元が Issue でない項目に真が来ても、閉じる予定を足さず、完了にするだけである(閉じる元がないため)。
const completeNoChangeBody = z.strictObject({
  inputRequestId: entityId,
  closeIssue: z.boolean(),
});

// 実行の値を変える本文。今変えられるのは、PR を閉じた理由だけである。値は domain の一覧から作る。余計な項目を持つ本文は断る。
const runChangeBody = z.strictObject({ closeReason: z.enum(CLOSE_REASONS) });

// 一覧の件数。省くと既定の件数で、上限を置き、一度に読む行の数を抑える。
const pageLimit = z.coerce
  .number()
  .int()
  .positive()
  .max(LIST_MAX_LIMIT)
  .default(LIST_DEFAULT_LIMIT);

// 終わった項目の一覧の問い合わせ。件数は、画面が「さらに表示」で増やした数を、そのまま送る。
export const finishedWorkItemsQuery = z.object({
  limit: pageLimit,
  productId: entityId.optional(),
});

// 期間の数字の問い合わせの日付。JST の `YYYY-MM-DD` で、暦にない日付は断る。文字列のまま持つ。
// 送る側(`afkctl` の型)が、送る値と同じ文字列の型で読めるようにするため。期間にするのは `jstPeriod` である。
// MCP の入口も、ツールの入力に使う。
export const jstDay = z
  .string()
  .regex(JST_DAY_PATTERN, { abort: true })
  .refine((text) => parseJstDay(text) !== undefined);

// 期間の数字の問い合わせ。どちらの日付も省ける。始まりが終わりより後なら、終わりの欄の誤りにする。MCP の入口も、ツールの入力に使う。
// 形が合う日付は、文字列のまま日の順に比べられる。
export const metricsQuery = z
  .object({ since: jstDay.optional(), until: jstDay.optional() })
  .refine(
    (query) =>
      query.since === undefined ||
      query.until === undefined ||
      query.since <= query.until,
    { path: ["until"] },
  );

// 絞り込みに使う claude の版。記録するときと同じ形だけを受ける(`CLAUDE_CODE_VERSION_PATTERN`)。
// MCP の入口も、ツールの入力に使う。メッセージは、MCP の入口が呼ぶ側に返す。
export const claudeCodeVersionQuery = z
  .string()
  .regex(CLAUDE_CODE_VERSION_PATTERN, {
    message:
      "Invalid Claude Code version: use 1 to 40 letters, digits, '.', '+' or '-'.",
  });

// 繰り返している失敗の問い合わせ。期間の決まりは `metricsQuery` と同じで、claude の版を足す。
// 版を書くと、その版を起動の1回でも使った、失敗した実行だけを数える。MCP の入口も、ツールの入力に使う。
export const repeatedFailuresQuery = metricsQuery.safeExtend({
  claudeCodeVersion: claudeCodeVersionQuery.optional(),
});

// 設定の履歴の問い合わせ。期間の決まりは `metricsQuery` と同じで、件数の上限を足す。
// 件数の決まりは、終わった項目の一覧(`finishedWorkItemsQuery`)と同じである(`pageLimit`)。
const settingChangesQuery = z
  .object({
    since: jstDay.optional(),
    until: jstDay.optional(),
    limit: pageLimit,
  })
  .refine(
    (query) =>
      query.since === undefined ||
      query.until === undefined ||
      query.since <= query.until,
    { path: ["until"] },
  );

// 期間の数字を区切って返す問い合わせ。始まりと区切る単位は必須で、終わりは省ける(省くと今日まで)。
// 終わりを書いたときの、始まりが後の誤りは、`metricsQuery` と同じく終わりの欄の誤りにする。MCP の入口も、ツールの入力に使う。
// 終わりを省いたときの、今日より後の始まりと、区切りの数の上限は、今日を知るユースケースが断る(`seriesFailureErrors`)。
export const metricsSeriesQuery = z
  .object({
    since: jstDay,
    until: jstDay.optional(),
    by: z.enum(SERIES_STEPS),
  })
  .refine((query) => query.until === undefined || query.since <= query.until, {
    path: ["until"],
  });

/**
 * 区切りの数字を返せなかった理由を、400 の本文の誤りにする。
 *
 * 始まりが終わり(今日)より後なら終わりの欄、区切りが多すぎるなら始まりの欄の誤りにする。
 *
 * @param reason ユースケースが返した理由。
 * @returns 400 の本文の `errors`。形の違いと同じ形にそろえる。
 */
export function seriesFailureErrors(reason: SplitFailure): InvalidType[] {
  return [
    {
      field: reason === "since_after_until" ? "until" : "since",
      code: "invalid_type",
    },
  ];
}

const repositoryPath = z.object({ id: entityId, repositoryId: entityId });

// 外す要求の本文。待機中、失敗、マージ後の CI 待ちの項目が使うことを、利用者が確かめたかを送る。本文がなければ、確かめていないものとする。
const removeRepositoryBody = z.object({
  confirmed: z.boolean().default(false),
});

// 中身を使わない POST の本文。元に戻す、やり直す、一時停止、再開などで共有する。
// requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを受け取る。
const emptyBody = z.object({});

// 形だけを見る。文字数などの決まりは domain が見る。追加と名前の変更で共有する。
const productNameBody = z.object({ name: z.string() });

// プロダクトの Issue のラベルの接頭辞を決める本文。形だけを見る。文字の決まりは domain が見る。
// null と空文字は、ファクトリー全体の接頭辞に合わせることを表す。省くことは許さない。
const productIssueLabelBody = z.object({ prefix: z.string().nullable() });

const ISSUE_LABEL_INVALID_TYPE: InvalidType = {
  field: "prefix",
  code: "invalid_type",
};

// GitHub のノードの ID の形。gh の引数に渡すので、英数字と `_`、`-`、`=`、`+`、`/` だけを受ける。
const githubNodeId = z.string().regex(/^[A-Za-z0-9_=+/-]{1,200}$/);

// 候補の一覧から選んだリポジトリの ID。サーバーは、この ID で GitHub に確かめ直してから登録する。
const addRepositoryBody = z.object({ githubId: githubNodeId });

// 「元に戻す」で登録し直すリポジトリ。ふだんは ID を送る。ID を持たない行を外したときだけ、正式な名前を送る。
// 登録とは別の経路にする。外したものを戻す操作を、API を読むだけで見分けられるようにするため。
// 両方の鍵を持つ本文は断る。どちらで引くかを、サーバーが勝手に選ばないため。
const restoreRepositoryBody = z.union([
  z.strictObject({ githubId: githubNodeId }),
  z.strictObject({ fullName: z.string().refine(isFullName) }),
]);

// 登録と元に戻すの本文の形の違い。本文のキーは `githubId` か `fullName` だが、エラーの欄は `repository` に揃える。
// 画面のリポジトリの欄は1つで、形の誤りも決まりの誤りも、同じ欄のエラーとして扱うため。
const REPOSITORY_INVALID_TYPE: InvalidType = {
  field: "repository",
  code: "invalid_type",
};

// 拡張リポジトリを結ぶ要求の本文。候補の一覧から選んだリポジトリの ID だけを送る。
// 欄の名前は、作業するリポジトリの欄(`repository`)と分けて `extension` にする。
// `ifEmpty` が真なら、結んでいるものがないときだけ結ぶ。「元に戻す」が、新しく結んだものを置き換えないために送る。
const setExtensionBody = z.object({
  githubId: githubNodeId,
  ifEmpty: z.boolean().optional(),
});

// 外す要求の本文。外すリポジトリの ID を送る。今結んでいるものと違えば、外さずに 409 を返す。
const clearExtensionBody = z.object({ githubId: githubNodeId });

const EXTENSION_INVALID_TYPE: InvalidType = {
  field: "extension",
  code: "invalid_type",
};

// 拡張リポジトリを新しく作る要求の本文。リポジトリの名前(`name` か `owner/name`)だけを送る。
// 公開の種類や中身は選べない。形だけを見る。名前の決まりは domain が見る。
const createExtensionRepositoryBody = z.object({ name: z.string() });

const CREATE_INVALID_TYPE: InvalidType = {
  field: "name",
  code: "invalid_type",
};

// 候補の一覧の問い合わせ。`refresh=1` なら、覚えた一覧を使わずに読み直す。
// `for` は候補の使い道。省くと、作業するリポジトリの候補にする(`work`)。
// 使い道ごとに、もう一方に使われているリポジトリを除く。
const repositoryCandidatesQuery = z.object({
  refresh: z.literal("1").optional(),
  for: z.enum(CANDIDATE_PURPOSES).default("work"),
});

// 形だけを見る。範囲などの決まりは domain が見る。送った項目だけを変え、省いた項目は変えない。
// 数の項目は、型も domain に任せる(数でなければ invalid_value)。ここで数でないものを断ると、
// ほかの項目の範囲の誤りが返らず、画面が1回の保存で誤りをすべて出せないため。
// 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
const factorySettingsBody = z
  .object({
    autoRun: z.boolean().optional(),
    keepAwake: z.boolean().optional(),
    issueIntake: z.boolean().optional(),
    pullRequestReview: z.boolean().optional(),
    pullRequestReviewPosting: z.boolean().optional(),
    reviewDraft: z.unknown().optional(),
    reviewFindingFix: z.boolean().optional(),
    prePrReview: z.boolean().optional(),
    mergedAudit: z.boolean().optional(),
    timeLimitMinutes: z.unknown().optional(),
    budgetUsd: z.unknown().optional(),
    usageThresholdPercent: z.unknown().optional(),
    weeklyUsageThresholdPercent: z.unknown().optional(),
    reviewBacklogLimit: z.unknown().optional(),
    issueLabelPrefix: z.unknown().optional(),
    // モデルと effort は、値か null(渡さない)である。値の一覧は domain が見る。
    agentModel: z.unknown().optional(),
    agentEffort: z.unknown().optional(),
    planModel: z.unknown().optional(),
    reviewModel: z.unknown().optional(),
    textModel: z.unknown().optional(),
    readinessModel: z.unknown().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    path: [],
  });

// 実行の拡張の記録。DB には JSON の文字列で持つので、読み戻して形を確かめてから返す。
// 種類と段の値は、domain の一覧から作る。値が増えても、ここを直さずに読める。
// 型は domain の記録に結ぶ。項目の名前や型が変わったら、ここが型検査で落ちる。値の増減は、型だけでは見つからない。
const extensionRecordSchema: z.ZodType<MergedExtensions["record"]> = z.array(
  z.object({
    kind: z.enum(EXTENSION_RECORD_KINDS),
    name: z.string(),
    stage: z.enum(EXTENSION_STAGES),
    sha: z.string().nullable(),
  }),
);

// 並べ替えの本文。`afterId` は直前に来る項目の ID で、先頭へ動かすときは null を送る。キーは省けない。
// 自分自身の直後へは動かせないので、パスの ID と同じ値も、形の違いとして 400 にする。
// 400 の判定は、ここだけに置く。
export function moveWorkItemBody(id: string) {
  return z
    .object({ afterId: entityId.nullable() })
    .refine((body) => body.afterId !== id, { path: ["afterId"] });
}

// 問い合わせの形を見る。形が違えば、違った項目ごとに `invalid_type` を並べて 400 を返す。
function queryParams<T extends z.ZodType>(schema: T) {
  return validator("query", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

// パスの ID の形を、本文より先に見る。UUID の形でなければ、本文も DB も見ずに 404 を返す。
function pathParams<T extends z.ZodType>(schema: T) {
  return validator("param", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return c.json(NOT_FOUND, 404);
    return parsed.data;
  });
}

export function toInvalidTypes(error: z.ZodError): InvalidType[] {
  return error.issues.map((issue) => ({
    field: issue.path.join("."),
    code: "invalid_type",
  }));
}

// JSON の本文の形を見る。形が違えば、`toErrors` が作ったエラーを並べて 400 を返す。
// 既定では、違った欄ごとに `invalid_type` を並べる。
function jsonBody<T extends z.ZodType>(
  schema: T,
  toErrors: (error: z.ZodError) => InvalidType[] = toInvalidTypes,
) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toErrors(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

// プロダクトは、効いている値を `productId` の名前で返す。生の値は返さない。消したプロダクトを未定として見せるため。
// 名前は返さない。画面が、ルートの loader が読むプロダクトの一覧から ID で引く。
// 選んだリポジトリの生の値は返さない。実際に使うリポジトリを `repository` の名前で返す(決まらなければ null。終わった項目は、決める読みをしないので、欄ごと返さない)。
// 着手できない理由の行き先(設定の画面のリポジトリの行)を決めるのに使う。
// 実行は、一覧の行に出す要約だけを返す。全体は `/api/work-items/:id/runs` が返す。
export function toSummaryResponse(item: ListedWorkItem) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    source: item.source,
    status: item.status,
    productId: item.effectiveProductId,
    createdAt: item.createdAt.toISOString(),
    finishedAt: toIsoOrNull(item.finishedAt),
    run:
      item.run === null
        ? null
        : {
            phase: item.run.phase,
            fixCount: item.run.fixCount,
            result: item.run.result,
            failureKind: item.run.failureKind,
            startedAt: item.run.startedAt.toISOString(),
            prNumber: item.run.prNumber,
            prUrl: item.run.prUrl,
            pauseReason: item.run.pauseReason,
            // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
            resumeRequested: item.run.resumeRequestedAt !== null,
            // 一時停止した行に、止まるまでに動いていた時間を出すため。
            activeMs: item.run.activeMs,
            pausedMs: item.run.pausedMs,
            resumesAt: resumesAtOf(item.run),
            // 修正の実行は、PR を作った実行を指す。行が、修正の実行の進み具合と失敗を、ふつうの実行と分けて出すため。
            originRunId: item.run.originRunId,
          },
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    // 実行を始めていない修正依頼があるか。内容は、一覧には載せない。
    changeRequestQueued: item.changeRequestQueued,
    // 確認待ちの項目の PR が、既定のブランチと衝突しているか。MCP の入口には出さない。
    pullRequestConflicting: item.pullRequestConflicting,
    // 元の Issue に、確認済みにしていない変化があるか。変化の中身は、一覧には載せない。一覧の行が、項目を開かなくても気づける印を出す。MCP の入口には出さない(人の出番の `issue_changed` で知らせる)。
    issueChanged: item.issueChanged,
    // マージした PR の、マージの後の問題を、確認済みにしていないか。問題の中身は、一覧には載せない。一覧の行が、項目を開かなくても気づける印を出す。MCP の入口には出さない(人の出番の `post_merge_problem` で知らせる)。
    postMergeProblem: item.postMergeProblem,
    // 入力待ちの項目の、開いた止まりが、人の答えを待っているか、続きの枠を待っているか。一覧の行の2行目が使う。MCP の入口には出さない。
    inputState: item.inputState,
    // 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているか。待っている間は、人の出番ではない。一覧が、項目を置くタブと区切りと、2行目の文を決める。MCP の入口には出さない。
    findingFixWait: item.findingFixWait,
  };
}

// 原因の項目と不具合の項目が、互いを指すリンク。
function toLinkResponse(link: WorkItemLink) {
  return {
    id: link.id,
    number: link.number,
    title: link.title,
    status: link.status,
  };
}

// リポジトリは、実際に使う値を `repository` の名前で返す。選んだ生の値は返さない。
// 外したリポジトリを選んだままの項目を、決まらない値(null)として見せるため。
export function toDetailResponse(item: WorkItemDetail) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    description: item.description,
    source: item.source,
    status: item.status,
    productId: item.effectiveProductId,
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    configIssues: item.configIssues,
    extensionIssues: item.extensionIssues,
    canceledMidRun: item.canceledMidRun,
    // 人が選んだパターン。選んでいなければ null(種別の既定のパターンを使う)。画面と CLI が、既定と違うときだけ出す。
    pattern: item.pattern ?? null,
    // 開いた入力待ちの止まり。画面と CLI が、「続ける」に添える止まりの ID と、答えたかと、止まりの中身を読む。MCP の入口には出さない(「続ける」を渡していないため)。
    // エージェントの最後の文(`agentMessage`)は、エージェントが書いた文なので、画面と CLI は平文で出す。事実のパスと検証の名前は、リポジトリが書いた文である。
    inputRequest:
      item.inputRequest === null
        ? null
        : {
            id: item.inputRequest.id,
            state: item.inputRequest.state,
            failureKind: item.inputRequest.failureKind,
            facts: item.inputRequest.facts,
            factsUnreadable: item.inputRequest.factsUnreadable,
            agentMessage: item.inputRequest.agentMessage,
            agentMessageTruncated: item.inputRequest.agentMessageTruncated,
            askedAt: item.inputRequest.askedAt.toISOString(),
            note: item.inputRequest.note,
            answeredAt: toIsoOrNull(item.inputRequest.answeredAt),
            // 画面が「変更不要で完了にする」を出すか。止まったときの写しから決めた安い判定で、完了にしてよいかは、操作を受けたサーバーが決める。
            completable: item.inputRequest.completable,
          },
    // GitHub のコメントの受け取りの状態。画面が、止めている理由を出す。MCP の入口には出さない。
    commentIntake: item.commentIntake,
    // 受け取りが、回数の上限で待っているときの、再開の時刻。画面と CLI が、待っていることを出す。MCP の入口には出さない。
    commentIntakeResumesAt: isoOfMsOrNull(item.commentIntakeResumesAtMs),
    // 確認待ちの調査を完了にできるときの、人が見る結果の実行の ID。できなければ null。画面が、「完了にする」を出すかと、送る実行の ID に使う。MCP の入口には出さない。
    confirmRunId: item.confirmRunId,
    // 確認待ちの項目の PR が、既定のブランチと衝突しているか。画面と CLI が、直し方を出す。MCP の入口には出さない。
    pullRequestConflicting: item.pullRequestConflicting,
    // 作業項目の元になった GitHub の Issue。Issue から足した項目だけが持つ。画面と CLI が、Issue へのリンクを出す。MCP の入口には出さない。
    issue:
      item.issue === null
        ? null
        : {
            repository: item.issue.repository,
            number: item.issue.number,
            url: item.issue.url,
            // 足した後に見つけた、本文の編集とコメントの追加で、確認済みにしていないもの。時刻と数だけで、文も書いた人も持たない。画面と CLI が、知らせを出す。MCP の入口には出さない。
            changes:
              item.issue.changes === null
                ? null
                : {
                    bodyEditedAt: toIsoOrNull(item.issue.changes.bodyEditedAt),
                    newComments: item.issue.changes.newComments,
                    latestAt: item.issue.changes.latestAt.toISOString(),
                  },
          },
    // 作業項目の元になった GitHub の PR。PR から足したレビューの項目だけが持つ。画面と CLI が、PR へのリンクを出す。MCP の入口には出さない。
    pullRequest:
      item.pullRequest === null
        ? null
        : {
            repository: item.pullRequest.repository,
            number: item.pullRequest.number,
            url: item.pullRequest.url,
          },
    // 中止の項目の、ファクトリーが決めた理由(`issue_closed`と`pr_closed`)。ほかは null。画面と CLI が、中止の理由を出す。MCP の入口には出さない。
    cancelReason: item.cancelReason,
    // 待機中のレビューの項目が、再レビューを待っているときの、きっかけ(`reply`、`relabel`)。ほかは null。画面と CLI が、再レビューを待っていることを出す。MCP の入口には出さない。
    rereviewPending: item.rereviewPending,
    // 確認待ちのレビューの項目に、実行の間に受けたラベルの付け直しが残り、投稿が片づくのを待っているか。画面と CLI が、そのことを出す。MCP の入口には出さない。
    relabelKept: item.relabelKept,
    // 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているときの、待っているもの(`fix_queued`、`fix_running`、`rereview_pending`)。ほかは null。画面と CLI が、待っていることを出す。MCP の入口には出さない。
    findingFixWait: item.findingFixWait,
    // 完了の項目の、人の選びかファクトリーが決めた理由(`no_change_needed`、レビューの項目の `pr_merged` と `pr_closed` と `review_clean`、監査の `audit_clean` と `audit_recorded`)。ほかは null。画面と CLI が、完了の理由を出す。MCP の入口には出さない。
    doneReason: item.doneReason,
    // 変更不要で完了にした項目の、元の Issue の扱い(`keep_open`、`pending`、`closed`、`failed`)。元が Issue でない項目と、ほかの完了は null。画面と CLI が、完了の理由の2文目を出す。MCP の入口には出さない。
    issueClose: item.issueClose,
    // ファクトリーが作った PR の項目が持つ、その PR のレビューの項目へのリンク。ほかは null。画面と CLI が、レビューへのリンクと状態を出す。MCP の入口には出さない(レビューの結果を返さないため)。
    review:
      item.review === null
        ? null
        : {
            id: item.review.id,
            number: item.review.number,
            status: item.review.status,
            findingCount: item.review.findingCount,
            rereviewPending: item.review.rereviewPending,
            findingFixWait: item.review.findingFixWait,
          },
    // レビューの項目が持つ、レビューする PR を作った項目へのリンク。ファクトリーが作った PR でなければ null。画面と CLI が、元の項目へのリンクを出す。MCP の入口には出さない。
    originItem:
      item.originItem === null
        ? null
        : { id: item.originItem.id, number: item.originItem.number },
    // 不具合の項目が結んだ、原因の項目へのリンク。結んでいなければ null。画面と CLI が、「原因の項目」の行を出す。MCP の入口には、タイトルを除いて出す。
    cause: item.cause === null ? null : toLinkResponse(item.cause),
    // この項目を原因として結んだ不具合の項目へのリンク。古い順。画面と CLI が、「見つかった不具合」の行を出す。MCP の入口には、タイトルを除いて出す。
    defects: item.defects.map(toLinkResponse),
    // マージした PR の、マージのコミットの CI の様子(`waiting`、`pending`、`passed`、`failed`、`none`)。見せるものがなければ null。画面と CLI が、「マージ後」の行を出す。MCP の入口には出さない(人の出番の `post_merge_problem` で知らせる)。
    postMerge: item.postMerge,
    // 並んでいる修正依頼。画面が、依頼を出した後の帯の状態を決める。
    changeRequest:
      item.changeRequest === null
        ? null
        : {
            entries: item.changeRequest.entries.map((entry) =>
              toEntryResponse(entry, undefined, undefined),
            ),
            requestedAt: item.changeRequest.requestedAt.toISOString(),
            // 今の状態で始まるか。画面と CLI が、衝突の知らせを、頼む操作と一緒に出すかを決める。MCP の入口には出さない。
            willStart: item.changeRequest.willStart,
            // レビューの指摘だけの依頼を始めない理由。画面と CLI が、知らせの帯に出す。MCP の入口には出さない。
            findingHold: item.changeRequest.findingHold,
          },
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

// GitHub への返信の投稿の記録1件。画面と CLI が、返信の下の1行にする。MCP の入口には、出さない。
// `retry` は、確かに断られた投稿を、これから試し直すか。回数の上限に達していれば、偽。
// `thread` は、返信したスレッドを解決した結果。解決を試していなければ null。`retry` の決め方は同じである。
function toPostResponse(post: ReplyPost | undefined, resolve?: ThreadResolve) {
  return post === undefined
    ? null
    : {
        state: post.state,
        reason: post.reason,
        url: post.url,
        retry: post.attempts < MAX_POST_ATTEMPTS,
        thread:
          resolve === undefined
            ? null
            : {
                state: resolve.state,
                reason: resolve.reason,
                retry: resolve.attempts < MAX_POST_ATTEMPTS,
              },
      };
}

// 修正依頼の中身1件。画面と CLI が、種別と文と、修正の実行の答えと、その答えの GitHub への投稿の状態を出す。
// 答えは、エージェントの出力なので、画面と CLI は平文で出す。MCP の入口には、出さない。
function toEntryResponse(
  entry: ChangeRequestEntry,
  post: ReplyPost | undefined,
  resolve: ThreadResolve | undefined,
) {
  return {
    id: entry.id,
    kind: entry.kind,
    body: entry.body,
    // GitHub のコメントの出どころ。画面と CLI が、出どころの印に使う。`location` は `ファイル:行` で、ファイルを持たない種別は null になる。
    github:
      entry.github === null
        ? null
        : {
            location: entryLocation(entry.github) ?? null,
            outdated: entry.github.outdated,
          },
    // レビューの指摘の出どころ。画面と CLI が、出どころの印と、場所と、印と題に使う。`location` は `ファイル:行` で、PR 全体への指摘は null になる。指摘でない種別は null。
    finding:
      entry.finding == null
        ? null
        : {
            location: findingLocation(entry.finding) ?? null,
            label: entry.finding.label,
            title: entry.finding.title,
          },
    reply:
      entry.reply === null
        ? null
        : {
            kind: entry.reply.kind,
            body: entry.reply.body,
            repliedAt: entry.reply.repliedAt.toISOString(),
            post: toPostResponse(post, resolve),
          },
  };
}

// 時刻は ISO の文字列にする。分からない時刻は null のまま返す。
export function toIsoOrNull(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

// ミリ秒の時刻は ISO の文字列にする。分からない時刻は null のまま返す。
function isoOfMsOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

// 利用の上限で止めた実行が、再開してよくなる時刻。解除の時刻が知らされていなければ、止めた時刻から決めた値になる。
export function resumesAtOf(
  run: Pick<Run, "pauseReason" | "pausedAt" | "resumeAt">,
): string | null {
  const ms = autoResumeAtMs(run);
  return ms === null ? null : new Date(ms).toISOString();
}

function toUsageWindowResponse(window: UsageWindow) {
  return {
    key: window.key,
    utilization: window.utilization,
    resetsAt: window.resetsAt.toISOString(),
  };
}

export function toFactoryResponse(factory: Awaited<ReturnType<GetFactory>>) {
  const { settings, login, usage } = factory;
  return {
    settings: {
      autoRun: settings.autoRun,
      keepAwake: settings.keepAwake,
      issueIntake: settings.issueIntake,
      pullRequestReview: settings.pullRequestReview,
      pullRequestReviewPosting: settings.pullRequestReviewPosting,
      reviewDraft: settings.reviewDraft,
      reviewFindingFix: settings.reviewFindingFix,
      prePrReview: settings.prePrReview,
      mergedAudit: settings.mergedAudit,
      timeLimitMinutes: settings.timeLimitMinutes,
      budgetUsd: settings.budgetUsd,
      usageThresholdPercent: settings.usageThresholdPercent,
      weeklyUsageThresholdPercent: settings.weeklyUsageThresholdPercent,
      reviewBacklogLimit: settings.reviewBacklogLimit,
      issueLabelPrefix: settings.issueLabelPrefix,
      agentModel: settings.agentModel,
      agentEffort: settings.agentEffort,
      planModel: settings.planModel,
      reviewModel: settings.reviewModel,
      textModel: settings.textModel,
      readinessModel: settings.readinessModel,
    },
    // ラベルの名前の固定の末尾。設定ではないので、`settings` には入れない。画面が、接頭辞の欄に添えるために読む。
    issueLabelSuffix: ISSUE_LABEL_SUFFIX,
    login: {
      loggedIn: login.loggedIn,
      expiresAt: toIsoOrNull(login.expiresAt),
      command: login.command,
    },
    usage:
      usage === null
        ? null
        : {
            status: usage.status,
            resetsAt: toIsoOrNull(usage.resetsAt),
            limitType: usage.limitType,
            windows: usage.windows.map(toUsageWindowResponse),
          },
    usageBlockingWindow:
      factory.usageBlockingWindow === null
        ? null
        : toUsageWindowResponse(factory.usageBlockingWindow),
    running: factory.running,
    idleReason: factory.idleReason,
    inReviewCount: factory.inReviewCount,
    pausedCount: factory.pausedCount,
    awaitingInputCount: factory.awaitingInputCount,
    gateReviewCount: factory.gateReviewCount,
    // 答えた後で、続きの枠を待っている止まりの数。画面が、読み直しを続けるかを決める。MCP の入口には出さない。
    inputQueuedCount: factory.inputQueuedCount,
    configsUnread: factory.configsUnread,
    usageLimitEndsAt:
      factory.usageLimitEndsAtMs === null
        ? null
        : new Date(factory.usageLimitEndsAtMs).toISOString(),
    fixLimit: factory.fixLimit,
    blocked: factory.blocked,
    attention: factory.attention,
  };
}

// 修正の後の再レビューの状態。待っているときだけ、「PR のレビュー」が切れているかと、待っている理由を持つ。
function toFixRereviewResponse(view: ListedRun["fixRereview"]): {
  readonly outcome: "pending" | FixRereviewOutcome;
  readonly reviewOff: boolean;
  readonly waiting: FixRereviewWaitReason | null;
} | null {
  if (view == null) return null;
  return view.kind === "pending"
    ? { outcome: "pending", reviewOff: !view.reviewOn, waiting: view.waiting }
    : { outcome: view.outcome, reviewOff: false, waiting: null };
}

// レビューの実行の、投稿の状態。読んだ場所は、読むだけの実行だけが確かめる。コードを動かせる実行は、確かめない(null)。
function toReviewPostResponse(view: ListedRun["reviewPost"]) {
  if (view === null) return null;
  const { post } = view;
  return {
    enabled: view.enabled,
    // 実行を始めたきっかけと、1つ前のレビューの版と、自動の再レビューをあと何回行えるか。画面と CLI が、再レビューの始まり方を伝える。
    trigger: view.trigger,
    followsHeadSha: view.followsHeadSha,
    rereviewsLeft: rereviewsLeft(view.replyStreak),
    rereviewLimit: REREVIEW_LIMIT,
    // 投稿が書いた行のコメントの数。読み戻すまでは null。返信が再レビューを始めるのは行のコメントの下だけなので、画面と CLI が、回数を言うかを決める。
    lineComments: view.lineComments,
    // 人が「GitHub に投稿する」を頼んである(まだ書いていないものを含む)か、今、頼めるか。画面と CLI が、投稿の行の文とボタンを決める。MCP の入口には出さない。
    requested: view.requested,
    // 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果。結果ごとの数である。画面と CLI が、1行にする。MCP の入口には出さない。
    threadResolves: view.threadResolves,
    // 「PR のレビュー」が入っているか。切れている間は、頼んだ投稿も書かれない。画面と CLI が、投稿の行の文を決める。
    reviewOn: view.reviewOn,
    requestable: view.postRequest === "requestable",
    readsCheck: view.mode === "read_only" ? readsVerdict(view.reads) : null,
    readCount: view.reads.reads,
    post:
      post === null
        ? null
        : {
            state: post.state,
            reason: post.reason,
            attempts: post.attempts,
            // もう試されないか。画面が、「N 回試して終えました。」と伝え、やり直せるときは「やり直す」でやり直せることを添える。
            final: isFinalReviewPost(post),
            url: post.url,
            draft: post.draft,
            status: post.status,
            // 下書きを、見張る長さを過ぎて、もう読み戻していないか。画面が、そう伝える。
            unwatched: view.draftUnwatched,
            updatedAt: post.updatedAt.toISOString(),
          },
  };
}

// 変更の要約は、種類に、人に見せる理由を添えて返す。理由は domain が種類から決める(`reviewFlagReason`)。
function toChangeSummaryResponse(summary: ChangeSummary | null) {
  return summary === null
    ? null
    : {
        ...summary,
        flags: summary.flags.map((flag) => ({
          ...flag,
          reason: reviewFlagReason(flag.kind),
        })),
      };
}

// 危険度は、段階と、理由の鍵に、人に見せる短い名前を添えて返す。名前は domain が鍵から決める(`riskReasonLabel`)。
function toRiskResponse(risk: RiskAssessment | null) {
  return risk === null
    ? null
    : {
        tier: risk.tier,
        reasons: risk.reasons.map((code) => ({
          code,
          reason: riskReasonLabel(code),
        })),
      };
}

// 拡張の記録は、JSON の文字列ではなく、読み戻した値で返す。画面が読み直さずに使えるようにするため。
// 作業項目の ID は、パスで指したものなので返さない。
export function toRunResponse(run: ListedRun) {
  return {
    id: run.id,
    attempt: run.attempt,
    repository: run.repository,
    branch: run.branch,
    startSha: run.startSha,
    phase: run.phase,
    // 実行が通った工程のパターン。画面が、回ごとに段階の並びを作る。記録のない古い実行は null(種別の既定)。
    pattern: run.pattern ?? null,
    fixCount: run.fixCount,
    result: run.result,
    failureKind: run.failureKind,
    failureDetail: run.failureDetail,
    failedCheck: run.failedCheck,
    startedAt: run.startedAt.toISOString(),
    finishedAt: toIsoOrNull(run.finishedAt),
    activeMs: run.activeMs,
    costUsd: run.costUsd,
    sessionId: run.sessionId,
    prNumber: run.prNumber,
    prUrl: run.prUrl,
    pauseReason: run.pauseReason,
    // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
    resumeRequested: run.resumeRequestedAt !== null,
    pausedMs: run.pausedMs,
    resumesAt: resumesAtOf(run),
    extensions:
      run.extensions === null
        ? null
        : extensionRecordSchema.parse(JSON.parse(run.extensions)),
    // 実行の起動が使った claude の版。使った順で、重ねない。ファクトリーが `system/init` から読み、版の形を確かめた値で、エージェントの文ではない。画面と CLI と MCP の入口が出す。
    claudeCodeVersions: run.claudeCodeVersions,
    // 実行の起動で動いたモデルの完全な名前。使った順で、重ねない。ファクトリーが `system/init` と `result` から読み、名前の形を確かめた値で、エージェントの文ではない。画面と CLI と MCP の入口が出す。
    models: run.models,
    // 頼んだモデルと違う系統のモデルだけが動いた起動が、1つでもあるか。分からない起動は数えない。
    modelMismatch: run.modelMismatch,
    closeReason: run.closeReason,
    // 画面が、閉じた理由を選ぶ並びを置く回を決める。
    prClosed: run.prClosed,
    // コミットを足さずに成功で終えた実行の終わり方。画面が、修正の実行の印を終わり方で決める。
    noCommitEnding: run.noCommitEnding,
    // 修正の実行は、PR を作った実行を指す。PR を作る実行は null。
    originRunId: run.originRunId,
    // 調査報告(概要、結論、確かめていないこと、次の一手、調査内容)。エージェントが書いた文なので、画面と CLI は、安全に出す。調査の流れの、成功した実行だけが持つ。一覧の行と MCP の入口には、出さない。
    report: run.report,
    // 報告が保存されているのに、読み戻せなかったか。画面が、「まだありません」とは別の文を出す。
    reportUnreadable: run.reportUnreadable,
    // レビュー報告(概要、指摘、確かめていないこと、方式と先頭のコミット、再レビューの前の指摘ごとの結果)。エージェントが書いた文なので、画面と CLI は、平文で出す。レビューの流れの、成功した実行だけが持つ。一覧の行と MCP の入口には、出さない。
    reviewReport: run.reviewReport,
    // レビュー報告が保存されているのに、読み戻せなかったか。画面が、「まだありません」とは別の文を出す。
    reviewReportUnreadable: run.reviewReportUnreadable,
    // レビューの実行の、GitHub への投稿の状態と、読んだ場所の確かめ。画面と CLI が、結果の下に出す。レビューの実行でなければ null。
    reviewPost: toReviewPostResponse(run.reviewPost),
    // 投稿の状態を表す語だけ。MCP の入口には、この語だけを出す。投稿の記録がなければ null。
    reviewPostState: run.reviewPost?.post?.state ?? null,
    // push した変更の大きさと、人の確認が要る変更の種類(`reason` は、種類の日本語の理由)。画面の変更はまだなく、`afkctl show` と MCP の入口が読む。残していない実行は null。
    changeSummary: toChangeSummaryResponse(run.changeSummary),
    // push した変更の危険度(`tier`)と、その理由(`code` は鍵、`reason` は日本語の文)。ファクトリーが固定の決まりで決めた値で、エージェントが書いた文ではない。画面の右の欄の「危険度」と、`afkctl show` が読む。決めていない実行は null。
    risk: toRiskResponse(run.risk),
    // レビューの実行の、指摘を元の項目の修正に渡す判断(`handed_off`か、渡さなかった理由)と、報告の指摘の件数。画面と CLI が、結果の下に1行で出す。判断していない実行は null。MCP の入口には出さない。
    handoff:
      run.handoff === null
        ? null
        : {
            outcome: run.handoff.outcome,
            findingCount: run.handoff.findingCount,
          },
    // 渡した指摘それぞれの、直し方の状態(`fixing`、`fixed`、`declined`、`failed`)。`reason` は、見送った指摘に、修正の実行が書いた理由。エージェントが書いた文なので、画面と CLI は、安全に出す。渡していない実行と、状態を言えない指摘は含めない。画面と CLI が、結果の指摘の横に出す。MCP の入口には出さない。
    findingFixes: run.findingFixes ?? [],
    // 渡した指摘を直す修正の実行が push した後の、再レビューの状態。`outcome` は、待っているとき(`pending`)、始めたとき(`started`)、始めなかった理由。画面と CLI が、指摘を渡した1行の次に出す。`reviewOff` は、待っている間に「PR のレビュー」が切れているか。渡していない実行と、修正の実行がまだ push していない実行は null。MCP の入口には出さない。
    fixRereview: toFixRereviewResponse(run.fixRereview),
    // PR 前のレビューの記録。記録した順で、新しいものが最後。`forcedReason` は、設定が切れていたのに対象にした理由(`risk` か `requirements`)。設定が理由なら null。`report` は、レビューした記録だけが持つ、エージェントが書いた報告(`reviewReport` と同じ形)。画面と CLI は、安全に出す。MCP の入口には、件数だけを出す。
    prePrReviews: run.prePrReviews.map((review) => ({
      headSha: review.headSha,
      outcome: review.outcome,
      reason: review.reason,
      report: review.report,
      costUsd: review.costUsd,
      activeMs: review.activeMs,
      forcedReason: review.forcedReason,
      createdAt: review.createdAt.toISOString(),
    })),
    // 要件の段階の要件。`summary` と `acceptanceCriteria` と `outOfScope` と `openQuestions` は、エージェントが書いた文。`digest` は、内容の指紋で、人の承認を内容に結ぶ値。要件の段階を通らない実行と、要件を記録していない実行は null。画面と CLI は、安全に出す。MCP の入口には、あることと費用と時間だけを出す。
    requirements:
      run.requirements === null
        ? null
        : {
            summary: run.requirements.summary,
            acceptanceCriteria: run.requirements.acceptanceCriteria,
            outOfScope: run.requirements.outOfScope,
            openQuestions: run.requirements.openQuestions,
            digest: run.requirements.digest,
            costUsd: run.requirements.costUsd,
            activeMs: run.requirements.activeMs,
            createdAt: run.requirements.createdAt.toISOString(),
            // 人が「この要件で進める」を押した時刻。今の要件の指紋で承認したときだけ。承認していないか、別の指紋の承認は null。
            approvedAt:
              documentApproved(run.requirements) &&
              run.requirements.approvedAt !== null
                ? run.requirements.approvedAt.toISOString()
                : null,
            // 要件の確認で、人がもう1回、要件のやり直しを頼めるか。上限に達していると false。画面が、操作を出すかを決める。
            redoable: run.requirementsRedoable,
          },
    // 要件のやり直しで足された実行の、人の注文。人が書いた文。画面と CLI が、回に出す。やり直しで足された実行でなければ null。MCP の入口には出さない。
    requirementsRedo: run.requirementsRedo,
    // 人が要件のやり直しを頼んで、終えた実行か。画面と CLI が、回の結果の呼び名に使う。
    requirementsRedone: run.requirementsRedone,
    // 設計の確認で、人が要件のやり直しを頼めるときの、承認した要件の指紋。頼めなければ null。画面が、設計の確認に、要件からやり直す操作を出すかを決め、頼むときに送る。MCP の入口には出さない。
    requirementsRedoDigestAtDesign: run.requirementsRedoDigestAtDesign,
    // 設計の段階の設計。`summary` と `approach` と `files` と `openQuestions` は、エージェントが書いた文。`digest` は、内容の指紋で、人の承認を内容に結ぶ値。設計の段階を通らない実行と、設計を記録していない実行は null。画面と CLI は、安全に出す。MCP の入口には、あることと費用と時間だけを出す。
    design:
      run.design === null
        ? null
        : {
            summary: run.design.summary,
            approach: run.design.approach,
            files: run.design.files,
            openQuestions: run.design.openQuestions,
            digest: run.design.digest,
            costUsd: run.design.costUsd,
            activeMs: run.design.activeMs,
            createdAt: run.design.createdAt.toISOString(),
            // 人が「この設計で進める」を押した時刻。今の設計の指紋で承認したときだけ。承認していないか、別の指紋の承認は null。
            approvedAt:
              documentApproved(run.design) && run.design.approvedAt !== null
                ? run.design.approvedAt.toISOString()
                : null,
            // 設計の確認で、人がもう1回、設計のやり直しを頼めるか。上限に達していると false。画面が、操作を出すかを決める。
            redoable: run.designRedoable,
          },
    // 設計のやり直しで足された実行の、人の注文。人が書いた文。画面と CLI が、回に出す。やり直しで足された実行でなければ null。MCP の入口には出さない。
    designRedo: run.designRedo,
    // 人が設計のやり直しを頼んで、終えた実行か。画面と CLI が、回の結果の呼び名に使う。
    designRedone: run.designRedone,
    // この実行が止まった入力待ちの止まりと、その行き先。画面と CLI が、止まった回の印に使う。止まらなかった実行は null。MCP の入口には出さない。
    inputRequest: run.inputRequest,
    // この実行が続きとして始まった止まりと、人が渡した補足。画面と CLI が、続きの回に補足を出す。続きの実行でなければ null。MCP の入口には出さない。
    continuesInputRequest: run.continuesInputRequest,
    // 修正の実行を始めた依頼。画面が、実行ごとに何を頼んだかを出す。
    changeRequest:
      run.changeRequest === null
        ? null
        : {
            entries: run.changeRequest.entries.map((entry) =>
              toEntryResponse(
                entry,
                run.changeRequest?.posts.get(entry.id),
                run.changeRequest?.resolves.get(entry.id),
              ),
            ),
            requestedAt: run.changeRequest.requestedAt.toISOString(),
            // 失敗か中止で終わったときの、PR への知らせの投稿の状態。
            notice: toPostResponse(run.changeRequest.notice ?? undefined),
          },
  };
}

export function toProductSummaryResponse(product: ProductListItem) {
  return {
    id: product.id,
    name: product.name,
    repositories: product.repositories,
  };
}

function toCandidateListResponse(list: CachedCandidates) {
  return {
    items: list.candidates.map((candidate) => ({
      githubId: candidate.githubId,
      fullName: candidate.fullName,
      isPrivate: candidate.isPrivate,
    })),
    fetchedAt: list.fetchedAt.toISOString(),
  };
}

/**
 * 登録の前の確かめの答えを、API と MCP の入口が返す形にする。
 *
 * `ready` は、足りないものがなく、エージェントが判断を返したか(`isReady`)。呼ぶ側が、決まりを写さずに読めるようにする。
 *
 * @param readiness ユースケースの答え。
 */
export function toReadinessResponse(readiness: WorkItemReadiness) {
  return {
    items: readiness.items,
    agent: readiness.agent,
    ready: isReady(readiness),
  };
}

function toProductResponse(product: ProductDetail) {
  return {
    id: product.id,
    name: product.name,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    repositories: product.repositories.map((repository) => ({
      id: repository.id,
      fullName: repository.fullName,
      githubId: repository.githubId,
      configMissing: repository.configMissing,
      setupInProgress: repository.setupInProgress,
      blocker:
        repository.blocker?.kind === "access"
          ? {
              ...repository.blocker,
              checkedAt: repository.blocker.checkedAt.toISOString(),
            }
          : repository.blocker,
    })),
    extension:
      product.extension === null
        ? null
        : {
            fullName: product.extension.fullName,
            githubId: product.extension.githubId,
            blocker: product.extension.blocker,
          },
    issueLabel: {
      prefix: product.issueLabel.prefix,
      name: product.issueLabel.name,
      factoryPrefix: product.issueLabel.factoryPrefix,
      // 固定の末尾。画面が、接頭辞の欄に添えるために読む。
      suffix: ISSUE_LABEL_SUFFIX,
      shared: product.issueLabel.shared.map((other) => ({
        id: other.id,
        name: other.name,
        repositories: other.repositories,
      })),
    },
    workItemCount: product.workItemCount,
  };
}

/** `createApi` に渡す選択。 */
type ApiOptions = {
  /**
   * 登録の前の確かめの要求が、検査を通り、本文を読んで検証し終えた後に呼ぶ。
   * Bun.serve の idleTimeout を、この要求だけ外すために使う。`/mcp` と同じ決め方である。
   * 検査の前や、本文を読む間は、通常の idleTimeout が掛かったままなので、本文を少しずつ送って、接続を握り続けることはできない。
   */
  readonly liftIdleTimeout?: (request: Request) => void;
};

/**
 * `/api` の下の Hono のアプリを作る。
 *
 * 先頭の middleware でリクエストを検査する。未知のパスは JSON の 404 を返す。
 * 400 以外の HTTPException は、その状態と、状態ごとに固定の文言の JSON を返す。
 * それ以外の予期しない例外は、中身を出さずに固定の JSON の 500 を返す。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `Bun.serve` の `/api` と `/api/*` から `fetch` を呼ぶアプリ。
 */
export function createApi(useCases: ApiUseCases, options: ApiOptions = {}) {
  const app = new Hono().basePath("/api");
  app.use(requestGuard);
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError((error, c) => {
    // このアプリで 400 の HTTPException を投げるのは、hono/validator だけである。
    // 本文を JSON として読めなかったときに投げる。
    if (error instanceof HTTPException && error.status === 400) {
      const errors: ApiFieldError[] = [{ field: "", code: "invalid_type" }];
      return c.json({ errors }, 400);
    }
    // 他の HTTPException は、例外の状態をそのまま返す。
    if (error instanceof HTTPException) {
      // 例外のメッセージは使わず、状態ごとに決まった標準の文言を返す。
      const message = STATUS_CODES[error.status] ?? FALLBACK_MESSAGE;
      return c.json({ error: message }, error.status);
    }
    console.error("Unexpected error in the API:", error);
    return c.json(INTERNAL_SERVER_ERROR, 500);
  });

  // RPC の型を後で取り出せるように、ルートは1つの式でつなげる。
  return app
    .get("/work-items", (c) => {
      const list = useCases.listWorkItems();
      return c.json(
        {
          items: list.items.map(toSummaryResponse),
          doneCount: list.doneCount,
          doneCountByProduct: Object.fromEntries(list.doneCountByProduct),
        },
        200,
      );
    })
    .get("/work-items/done", queryParams(finishedWorkItemsQuery), (c) => {
      // このルートは `/work-items/:id` より先に置く。後に置くと、`done` を ID として読み、404 を返すため。
      const { limit, productId } = c.req.valid("query");
      const page = useCases.listFinishedWorkItems({ limit, productId });
      return c.json(
        { items: page.items.map(toSummaryResponse), hasMore: page.hasMore },
        200,
      );
    })
    .get("/work-items/:id", pathParams(idPath), (c) => {
      const item = useCases.getWorkItem(c.req.valid("param").id);
      if (item === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toDetailResponse(item), 200);
    })
    .post("/work-items", jsonBody(addWorkItemApiBody), (c) => {
      const { source, hold, ...input } = c.req.valid("json");
      const result = useCases.addWorkItem(input, {
        source: source ?? "ui",
        ...(hold === true ? { status: "on_hold" as const } : {}),
      });
      if (!result.ok) {
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      }
      return c.json({ id: result.value.id }, 201);
    })
    .post("/work-items/readiness", jsonBody(addWorkItemBody), async (c) => {
      // 検査と本文の検証を通った。ここから先は、エージェントを待って長引くので、idleTimeout を外す。
      options.liftIdleTimeout?.(c.req.raw);
      // 画面が確かめの途中でダイアログを閉じると、接続が切れ、この合図が出て、エージェントが止まる。
      const result = await useCases.checkWorkItemReadiness(
        c.req.valid("json"),
        c.req.raw.signal,
      );
      if (result.ok) return c.json(toReadinessResponse(result.value), 200);
      if (result.reason === "invalid") {
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      }
      return c.json(conflict(result.reason), 409);
    })
    .patch(
      "/work-items/:id",
      pathParams(idPath),
      jsonBody(updateWorkItemApiBody),
      (c) => {
        const { id } = c.req.valid("param");
        const result = useCases.updateWorkItem(id, c.req.valid("json"));
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      },
    )
    .delete("/work-items/:id", pathParams(idPath), (c) => {
      const result = useCases.deleteWorkItem(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/work-items/:id/restore",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.restoreWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/work-items/:id/move",
      pathParams(idPath),
      validator("json", (value, c) => {
        // pathParams が UUID の形を先に確かめているので、ここで読めないことはない。
        // hono の validator の中では、パスの ID の型が付かないため、ここで読み直す。
        const { id } = idPath.parse(c.req.param());
        const parsed = moveWorkItemBody(id).safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const result = useCases.moveWorkItem(
          c.req.valid("param").id,
          c.req.valid("json").afterId,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/change-request",
      pathParams(idPath),
      jsonBody(changeRequestBody),
      (c) => {
        const result = useCases.requestChanges(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/conflict-resolution",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.requestConflictResolution(
          c.req.valid("param").id,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .delete("/work-items/:id/change-request", pathParams(idPath), (c) => {
      const result = useCases.withdrawChangeRequest(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
      return c.json(conflict(result.reason), 409);
    })
    .get("/products", (c) =>
      c.json(
        { items: useCases.listProducts().map(toProductSummaryResponse) },
        200,
      ),
    )
    .get("/repository-setups", (c) => {
      // 追加のダイアログが、リポジトリに合う種別だけを選べるようにする読み取り。
      // 判断はサーバーの着手の決まりが持つので、ここは案内の材料だけを返す。
      return c.json({ items: useCases.listRepositorySetups() }, 200);
    })
    .post("/products", jsonBody(productNameBody), (c) => {
      const result = useCases.addProduct(c.req.valid("json"));
      if (result.ok) return c.json({ id: result.value.id }, 201);
      const errors: readonly ApiProductFieldError[] = result.errors;
      // 生きているプロダクトと名前がぶつかったときは、入力の誤りではなく、今の状態とのぶつかりとして返す。
      if (result.reason === "conflict") return c.json({ errors }, 409);
      return c.json({ errors }, 400);
    })
    .get("/products/:id", pathParams(idPath), (c) => {
      const product = useCases.getProduct(c.req.valid("param").id);
      if (product === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toProductResponse(product), 200);
    })
    .patch(
      "/products/:id",
      pathParams(idPath),
      jsonBody(productNameBody),
      (c) => {
        const result = useCases.renameProduct(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiProductFieldError[] = result.errors;
        if (result.reason === "conflict") return c.json({ errors }, 409);
        return c.json({ errors }, 400);
      },
    )
    .put(
      "/products/:id/issue-label",
      pathParams(idPath),
      jsonBody(productIssueLabelBody, () => [ISSUE_LABEL_INVALID_TYPE]),
      (c) => {
        const result = useCases.setProductIssueLabel(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiProductIssueLabelFieldError[] = result.errors;
        return c.json({ errors }, 400);
      },
    )
    .delete("/products/:id", pathParams(idPath), (c) => {
      const result = useCases.deleteProduct(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/products/:id/restore",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.restoreProduct(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiProductFieldError[] = result.errors;
        return c.json({ errors }, 409);
      },
    )
    .post(
      "/products/:id/repositories",
      pathParams(idPath),
      jsonBody(addRepositoryBody, () => [REPOSITORY_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.addRepository(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({ id: result.value.id }, 201);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiRepositoryFieldError[] = result.errors;
        // gh で問い合わせられないのは、入力の誤りではなく、手元の環境の問題なので、503 にする。本文の形は 400 と同じ。
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .delete(
      "/products/:id/repositories/:repositoryId",
      pathParams(repositoryPath),
      jsonBody(removeRepositoryBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = useCases.removeRepository(
          id,
          repositoryId,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        // 使う項目があって外さないのは、今の状態とのぶつかりなので 409 にする。画面は `code` で、断りか確かめかを見分ける。
        // 確かめを先に見る。`not_found | in_use` を1つの型で持つので、2つを順に除いても、件数のある型に絞れないため。
        if (result.reason === "confirm_required") {
          return c.json(
            {
              code: "confirm_required" as const,
              workItemCount: result.workItemCount,
            },
            409,
          );
        }
        if (result.reason === "in_use") return c.json(REPOSITORY_IN_USE, 409);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/products/:id/repositories/restore",
      pathParams(idPath),
      jsonBody(restoreRepositoryBody, () => [REPOSITORY_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.restoreRepository(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiRepositoryFieldError[] = result.errors;
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .put(
      "/products/:id/extension",
      pathParams(idPath),
      jsonBody(setExtensionBody, () => [EXTENSION_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.setProductExtension(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 結ぶのを空のときに限ったのに、別のリポジトリを結んでいた。今の状態とのぶつかりなので 409 にする。
        if (result.reason === "occupied")
          return c.json(EXTENSION_OCCUPIED, 409);
        const errors: readonly ApiExtensionFieldError[] = result.errors;
        // gh で問い合わせられないのは、入力の誤りではなく、手元の環境の問題なので、503 にする。本文の形は 400 と同じ。
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .post(
      "/products/:id/extension/repository",
      pathParams(idPath),
      jsonBody(createExtensionRepositoryBody, () => [CREATE_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.createExtensionRepository(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) {
          return c.json(
            {
              fullName: result.fullName,
              templatePushed: result.templatePushed,
            },
            201,
          );
        }
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // もう結んでいるので、何も作っていない。今の状態とのぶつかりなので 409 にする。
        if (result.reason === "occupied")
          return c.json(EXTENSION_OCCUPIED, 409);
        // 作ったが、結べなかった。GitHub には、作ったリポジトリが残っている。
        if (result.reason === "not_linked") {
          return c.json(
            {
              code: "created_not_linked" as const,
              fullName: result.fullName,
              templatePushed: result.templatePushed,
            },
            409,
          );
        }
        if (result.reason === "rate_limited") {
          return c.json(
            { code: "rate_limited" as const, limit: result.limit },
            429,
          );
        }
        // 同梱のひな形を読めない。サーバーの側の前提が崩れていて、何も作っていない。gh で問い合わせられないときと同じに 503 にする。
        if (result.reason === "template_unreadable") {
          return c.json({ code: "template_unreadable" as const }, 503);
        }
        // 利用者の git の名前かメールアドレスが使えない。手元の環境の前提が足りず、何も作っていない。ひな形を読めないときと同じに 503 にする。
        if (result.reason === "git_identity_unusable") {
          return c.json({ code: "git_identity_unusable" as const }, 503);
        }
        // 作ったかどうか分からない。GitHub に問い合わせられなかった 503 とは分け、リポジトリが残っているかもしれないと伝える。
        if (result.reason === "unconfirmed") {
          return c.json({ code: "create_unconfirmed" as const }, 502);
        }
        const errors: readonly ApiExtensionRepositoryFieldError[] =
          result.errors;
        // gh で問い合わせられないのは、入力の誤りではなく、手元の環境の問題なので、503 にする。本文の形は 400 と同じ。
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .delete(
      "/products/:id/extension",
      pathParams(idPath),
      jsonBody(clearExtensionBody, () => [EXTENSION_INVALID_TYPE]),
      (c) => {
        const result = useCases.clearProductExtension(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 結んでいるものが、外すつもりのものと違う。今の状態とのぶつかりなので 409 にする。
        return c.json(EXTENSION_CHANGED, 409);
      },
    )
    .post(
      "/products/:id/extension/check",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.recheckProductExtension(
          c.req.valid("param").id,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // gh で問い合わせられないのは、手元の環境の問題なので、503 にする。画面は `code` で文を選ぶ(リポジトリの「再確認」と同じ形)。
        return c.json({ code: result.failure }, 503);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/repository-check",
      pathParams(repositoryPath),
      jsonBody(emptyBody),
      async (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = await useCases.recheckRepository(id, repositoryId);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // gh で問い合わせられないのは、手元の環境の問題なので、503 にする。画面は `code` で文を選ぶ(候補の一覧と同じ形)。
        return c.json({ code: result.failure }, 503);
      },
    )
    .get(
      "/github/repositories",
      queryParams(repositoryCandidatesQuery),
      async (c) => {
        const query = c.req.valid("query");
        const result = await useCases.listRepositoryCandidates({
          refresh: query.refresh === "1",
          purpose: query.for,
        });
        if (result.ok)
          return c.json(toCandidateListResponse(result.value), 200);
        // gh で問い合わせられないのは、手元の環境の問題なので、503 にする。画面は `code` で文を選ぶ。
        return c.json({ code: result.failure }, 503);
      },
    )
    .get("/factory", async (c) =>
      c.json(toFactoryResponse(await useCases.getFactory()), 200),
    )
    .get("/metrics", queryParams(metricsQuery), (c) => {
      const { since, until } = c.req.valid("query");
      return c.json(useCases.getMetrics(jstPeriod(since, until)), 200);
    })
    .get("/metrics/series", queryParams(metricsSeriesQuery), (c) => {
      const result = useCases.getMetricsSeries(c.req.valid("query"));
      if (result.ok) return c.json(result.value, 200);
      const errors = seriesFailureErrors(result.reason);
      return c.json({ errors }, 400);
    })
    .get("/repeated-failures", queryParams(repeatedFailuresQuery), (c) => {
      const { since, until, claudeCodeVersion } = c.req.valid("query");
      return c.json(
        toRepeatedFailuresResponse(
          useCases.getRepeatedFailures(jstPeriod(since, until), {
            claudeCodeVersion,
          }),
        ),
        200,
      );
    })
    .get("/audit-proposals", queryParams(metricsQuery), (c) => {
      const { since, until } = c.req.valid("query");
      return c.json(
        toAuditProposalsResponse(
          useCases.getAuditProposals(jstPeriod(since, until)),
        ),
        200,
      );
    })
    .patch(
      "/audit-proposals/:number",
      pathParams(auditProposalPath),
      jsonBody(auditProposalTreatmentBody),
      (c) => {
        const result = useCases.setAuditProposalTreatment(
          c.req.valid("param").number,
          c.req.valid("json").treatment,
        );
        if (result.ok) return c.body(null, 204);
        return c.json(NOT_FOUND, 404);
      },
    )
    .get("/setting-changes", queryParams(settingChangesQuery), (c) => {
      const { since, until, limit } = c.req.valid("query");
      return c.json(
        toSettingChangesResponse(
          useCases.listSettingChanges({
            period: jstPeriod(since, until),
            limit,
          }),
        ),
        200,
      );
    })
    .patch("/factory/settings", jsonBody(factorySettingsBody), (c) => {
      const result = useCases.updateFactorySettings(c.req.valid("json"));
      if (result.ok) return c.body(null, 204);
      // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
      const errors: readonly ApiFieldError[] = result.errors;
      return c.json({ errors }, 400);
    })
    .get("/work-items/:id/runs", pathParams(idPath), (c) => {
      const runs = useCases.listRuns(c.req.valid("param").id);
      if (runs === undefined) return c.json(NOT_FOUND, 404);
      return c.json({ items: runs.map(toRunResponse) }, 200);
    })
    .post(
      "/work-items/:id/retry",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.retryWorkItem(
          c.req.valid("param").id,
          "human",
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/close-and-retry",
      pathParams(idPath),
      jsonBody(closePullRequestBody),
      async (c) => {
        const result = await useCases.closeAndRetryWorkItem(
          c.req.valid("param").id,
          {
            closeReason: c.req.valid("json").reason,
            prNumber: c.req.valid("json").prNumber,
          },
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // gh で PR を閉じられないのは、手元の環境か GitHub の側の問題で、状態の食い違いではないので、503 にする。画面は `code` で文を選ぶ。
        // `close_unconfirmed` は、gh が終わりを返さなかったとき。PR が閉じたか分からないので、`close_failed` と文を分ける。
        if (
          result.reason === "close_failed" ||
          result.reason === "close_unconfirmed"
        ) {
          return c.json({ code: result.reason }, 503);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/close-and-cancel",
      pathParams(idPath),
      jsonBody(closePullRequestBody),
      async (c) => {
        const result = await useCases.closeAndCancelWorkItem(
          c.req.valid("param").id,
          {
            closeReason: c.req.valid("json").reason,
            prNumber: c.req.valid("json").prNumber,
          },
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // gh で PR を閉じられないのは、手元の環境か GitHub の側の問題で、状態の食い違いではないので、503 にする。画面は `code` で文を選ぶ。
        // `close_unconfirmed` は、gh が終わりを返さなかったとき。PR が閉じたか分からないので、`close_failed` と文を分ける。
        if (
          result.reason === "close_failed" ||
          result.reason === "close_unconfirmed"
        ) {
          return c.json({ code: result.reason }, 503);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/confirm",
      pathParams(idPath),
      jsonBody(confirmBody),
      (c) => {
        const result = useCases.confirmWorkItem(c.req.valid("param").id, {
          runId: c.req.valid("json").runId,
        });
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/review-post",
      pathParams(idPath),
      jsonBody(reviewPostBody),
      async (c) => {
        const result = await useCases.requestReviewPost(
          c.req.valid("param").id,
          { runId: c.req.valid("json").runId },
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // GitHub で PR を読めなかったのは、状態の食い違いではなく、手元の環境か GitHub の側の問題なので、503 にする。何も変えていない。
        if (result.reason === "read_failed") {
          return c.json({ code: result.reason }, 503);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/issue-changes/ack",
      pathParams(idPath),
      jsonBody(acknowledgeIssueChangesBody),
      (c) => {
        const result = useCases.acknowledgeIssueChanges(
          c.req.valid("param").id,
          { seenAt: new Date(c.req.valid("json").latestAt) },
        );
        if (result.ok) return c.body(null, 204);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/work-items/:id/continue",
      pathParams(idPath),
      jsonBody(continueBody),
      async (c) => {
        const result = await useCases.continueWorkItem(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/complete-no-change",
      pathParams(idPath),
      jsonBody(completeNoChangeBody),
      async (c) => {
        const result = await useCases.completeNoChange(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/pause",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.pauseWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/hold",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.holdWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/release",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.releaseWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/resume",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.resumeWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/cancel",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.cancelWorkItem(
          c.req.valid("param").id,
          "human",
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/uncancel",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.uncancelWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .get(
      "/work-items/:id/runs/:runId/ci-files",
      pathParams(runPath),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.listCiFiles(id, runId);
        if (result.ok) return c.json(result.value, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .get(
      "/work-items/:id/runs/:runId/ci-files/content",
      pathParams(runPath),
      queryParams(ciFileQuery),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.readCiFile(
          id,
          runId,
          c.req.valid("query"),
        );
        if (result.ok) return c.json(result.value, 200);
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
          case "conflict":
            return c.json(conflict(result.reason), 409);
          case "not_listed": {
            // 一覧にないパスと、ファイルでないパスは、問い合わせの誤りとして返す。
            const errors: InvalidType[] = [
              { field: "path", code: "invalid_type" },
            ];
            return c.json({ errors }, 400);
          }
          case "too_large":
            return c.json(CONTENT_TOO_LARGE, 413);
        }
      },
    )
    .get("/work-items/:id/runs/:runId/log", pathParams(runPath), async (c) => {
      const { id, runId } = c.req.valid("param");
      const result = await useCases.readWorkLog(id, runId);
      if (result.ok) return c.json(result.value, 200);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/work-items/:id/runs/:runId/push-approval",
      pathParams(runPath),
      jsonBody(pushApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.approvePush(
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/runs/:runId/requirements-approval",
      pathParams(runPath),
      jsonBody(gateApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.approveGateDocument(
          "requirements",
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/runs/:runId/requirements-redo",
      pathParams(runPath),
      jsonBody(gateRedoBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.redoGateDocument(
          "requirements",
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(
          conflict(
            result.reason === "unaffordable"
              ? "requirements_unaffordable"
              : result.reason,
          ),
          409,
        );
      },
    )
    .post(
      "/work-items/:id/runs/:runId/design-approval",
      pathParams(runPath),
      jsonBody(gateApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.approveGateDocument(
          "design",
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/runs/:runId/design-redo",
      pathParams(runPath),
      jsonBody(gateRedoBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.redoGateDocument(
          "design",
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(
          conflict(
            result.reason === "unaffordable"
              ? "design_unaffordable"
              : result.reason,
          ),
          409,
        );
      },
    )
    .patch(
      "/work-items/:id/runs/:runId",
      pathParams(runPath),
      jsonBody(runChangeBody),
      (c) => {
        const { id, runId } = c.req.valid("param");
        const result = useCases.recordCloseReason(
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 閉じた PR を持たない実行には書けない。今の状態とのぶつかりとして返す。
        return c.json(conflict(result.reason), 409);
      },
    );
}

/** Hono RPC の型。`client/features/<機能名>/api/` だけが `import type` で参照する。 */
export type AppType = ReturnType<typeof createApi>;
