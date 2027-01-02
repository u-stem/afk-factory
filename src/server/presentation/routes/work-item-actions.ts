import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type ApiFieldError,
  conflict,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import { jsonBody, pathParams } from "@/server/presentation/routes/validators";
import { emptyBody, idPath } from "@/server/presentation/schemas/common";
import {
  acknowledgeIssueChangesBody,
  closePullRequestBody,
  completeNoChangeBody,
  confirmBody,
  continueBody,
  leftoverIssueBody,
  reviewPostBody,
} from "@/server/presentation/schemas/work-item-actions";

/**
 * タスクの状態を変える操作のルート。やり直す、PR を閉じる、完了にする、続ける、一時停止、保留、中止など。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function workItemActionRoutes(useCases: ApiUseCases) {
  return new Hono()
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
            entry: "screen",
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
            entry: "screen",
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
          entry: "screen",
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
          { runId: c.req.valid("json").runId, entry: "screen" },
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
      "/work-items/:id/rereview",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.requestRereview(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 投稿を頼む操作と同じく、GitHub で PR を読めなかったときは 503 にする。何も変えていない。
        if (result.reason === "read_failed") {
          return c.json({ code: result.reason }, 503);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/audit",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.requestMergedAudit(c.req.valid("param").id);
        // 足した監査のタスクを返す。画面と CLI が、どのタスクを足したかを言うため。
        if (result.ok) return c.json(result.item, 201);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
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
        // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
        }
      },
    )
    .post(
      "/work-items/:id/continue",
      pathParams(idPath),
      jsonBody(continueBody),
      async (c) => {
        const result = await useCases.continueWorkItem(
          c.req.valid("param").id,
          { ...c.req.valid("json"), entry: "screen" },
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
          { ...c.req.valid("json"), entry: "screen" },
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/leftover-issue",
      pathParams(idPath),
      jsonBody(leftoverIssueBody),
      (c) => {
        const result = useCases.decideLeftoverIssue(c.req.valid("param").id, {
          action: c.req.valid("json").action,
          entry: "screen",
        });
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
    );
}
