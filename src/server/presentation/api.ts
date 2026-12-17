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
import type { GetProduct } from "@/server/application/get-product";
import type { GetRepeatedFailures } from "@/server/application/get-repeated-failures";
import type { GetWorkItem } from "@/server/application/get-work-item";
import type { HoldWorkItem } from "@/server/application/hold-work-item";
import type { ListCiFiles } from "@/server/application/list-ci-files";
import type { ListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import type { ListProducts } from "@/server/application/list-products";
import type { ListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import type { ListRepositorySetups } from "@/server/application/list-repository-setups";
import type { ListRuns } from "@/server/application/list-runs";
import type { ListSettingChanges } from "@/server/application/list-setting-changes";
import type { ListWorkItems } from "@/server/application/list-work-items";
import type { MoveWorkItem } from "@/server/application/move-work-item";
import type { PauseWorkItem } from "@/server/application/pause-work-item";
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
import type { ExtensionRepositoryFieldError } from "@/server/domain/extension-repository";
import type { ProductIssueLabelFieldError } from "@/server/domain/issue-label";
import type { ProductFieldError } from "@/server/domain/product";
import type {
  ExtensionFieldError,
  RepositoryFieldError,
} from "@/server/domain/repository";
import { toAuditProposalsResponse } from "@/server/presentation/audit-proposals-response";
import { jstPeriod } from "@/server/presentation/jst-date";
import { toRepeatedFailuresResponse } from "@/server/presentation/repeated-failures-response";
import { requestGuard } from "@/server/presentation/request-guard";
import {
  type ApiFieldError,
  conflict,
  type InvalidType,
  NOT_FOUND,
  seriesFailureErrors,
  toInvalidTypes,
} from "@/server/presentation/responses/errors";
import { toFactoryResponse } from "@/server/presentation/responses/factory";
import {
  toCandidateListResponse,
  toProductResponse,
  toProductSummaryResponse,
} from "@/server/presentation/responses/products";
import { toRunResponse } from "@/server/presentation/responses/runs";
import {
  toDetailResponse,
  toReadinessResponse,
  toSummaryResponse,
} from "@/server/presentation/responses/work-items";
import {
  auditProposalPath,
  auditProposalTreatmentBody,
} from "@/server/presentation/schemas/audit-proposals";
import {
  emptyBody,
  idPath,
  runPath,
} from "@/server/presentation/schemas/common";
import {
  factorySettingsBody,
  settingChangesQuery,
} from "@/server/presentation/schemas/factory";
import {
  metricsQuery,
  metricsSeriesQuery,
  repeatedFailuresQuery,
} from "@/server/presentation/schemas/metrics";
import {
  addRepositoryBody,
  clearExtensionBody,
  createExtensionRepositoryBody,
  productIssueLabelBody,
  productNameBody,
  removeRepositoryBody,
  repositoryCandidatesQuery,
  repositoryPath,
  restoreRepositoryBody,
  setExtensionBody,
} from "@/server/presentation/schemas/products";
import {
  ciFileQuery,
  gateApprovalBody,
  gateRedoBody,
  pushApprovalBody,
  runChangeBody,
} from "@/server/presentation/schemas/runs";
import {
  acknowledgeIssueChangesBody,
  closePullRequestBody,
  completeNoChangeBody,
  confirmBody,
  continueBody,
  reviewPostBody,
} from "@/server/presentation/schemas/work-item-actions";
import {
  addWorkItemApiBody,
  addWorkItemBody,
  changeRequestBody,
  finishedWorkItemsQuery,
  moveWorkItemBody,
  updateWorkItemApiBody,
} from "@/server/presentation/schemas/work-items";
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

// 経路ごとに決まりのエラーの型を分ける。クライアントが、届かないコードの分岐を書かずに済むようにするため。
type ApiProductFieldError = ProductFieldError | InvalidType;
type ApiProductIssueLabelFieldError = ProductIssueLabelFieldError | InvalidType;
type ApiRepositoryFieldError = RepositoryFieldError | InvalidType;
type ApiExtensionFieldError = ExtensionFieldError | InvalidType;
type ApiExtensionRepositoryFieldError =
  ExtensionRepositoryFieldError | InvalidType;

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

const ISSUE_LABEL_INVALID_TYPE: InvalidType = {
  field: "prefix",
  code: "invalid_type",
};

// 登録と元に戻すの本文の形の違い。本文のキーは `githubId` か `fullName` だが、エラーの欄は `repository` に揃える。
// 画面のリポジトリの欄は1つで、形の誤りも決まりの誤りも、同じ欄のエラーとして扱うため。
const REPOSITORY_INVALID_TYPE: InvalidType = {
  field: "repository",
  code: "invalid_type",
};

const EXTENSION_INVALID_TYPE: InvalidType = {
  field: "extension",
  code: "invalid_type",
};

const CREATE_INVALID_TYPE: InvalidType = {
  field: "name",
  code: "invalid_type",
};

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
