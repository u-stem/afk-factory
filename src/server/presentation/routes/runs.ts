import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type ApiFieldError,
  conflict,
  type InvalidType,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import { toRunResponse } from "@/server/presentation/responses/runs";
import {
  jsonBody,
  pathParams,
  queryParams,
} from "@/server/presentation/routes/validators";
import { idPath, runPath } from "@/server/presentation/schemas/common";
import {
  ciFileQuery,
  designApprovalBody,
  gateApprovalBody,
  gateRedoBody,
  mockupRedoBody,
  pushApprovalBody,
  runChangeBody,
  screenshotPath,
} from "@/server/presentation/schemas/runs";

// 録画の応答のヘッダー。中身はリポジトリのコマンドが書いたもので、WebM とは限らない。
// 種類を固定し、ブラウザに中身から推し量らせない。画面のオリジンで、文書やスクリプトとして読ませないため。
const VIDEO_HEADERS = {
  "Content-Type": "video/webm",
  "X-Content-Type-Options": "nosniff",
} as const;

// 撮った画像の応答のヘッダー。中身はリポジトリのコマンドが書いたものなので、録画と同じく、種類を固定する。
// 画面に出た秘密の値が写りうるので、ブラウザに写しを残さない。
const SCREENSHOT_HEADERS = {
  "Content-Type": "image/png",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
} as const;

// 1つのファイルの中身が、返す上限を超えたとき。
const CONTENT_TOO_LARGE = { error: "Content Too Large" } as const;
const SERVICE_UNAVAILABLE = { error: "Service Unavailable" } as const;

/**
 * 実行の一覧と、実行の下のルート。CI のファイル、作業ログ、操作の録画、画面のモックアップ、実装した画面の画像、push と要件と設計の承認ややり直し。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function runRoutes(useCases: ApiUseCases) {
  return new Hono()
    .get("/work-items/:id/runs", pathParams(idPath), (c) => {
      const runs = useCases.listRuns(c.req.valid("param").id);
      if (runs === undefined) return c.json(NOT_FOUND, 404);
      return c.json({ items: runs.map(toRunResponse) }, 200);
    })
    .get("/work-items/:id/sandbox", pathParams(idPath), async (c) => {
      // 最新の実行が使う VM の様子。画面を開いている間だけ読む値なので、タスクの詳細には足さない。
      const found = await useCases.getRunSandbox(c.req.valid("param").id);
      if (found === undefined) return c.json(NOT_FOUND, 404);
      // VM がないこととは分ける。画面が、前に読めた様子を出し続けるため。
      if (found === "unreadable") return c.json(SERVICE_UNAVAILABLE, 503);
      return c.json(found, 200);
    })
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
      // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
      switch (result.reason) {
        case "not_found":
          return c.json(NOT_FOUND, 404);
      }
    })
    .get(
      "/work-items/:id/runs/:runId/recording",
      pathParams(runPath),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const video = await useCases.readRecording(id, runId);
        if (video === undefined) return c.json(NOT_FOUND, 404);
        // Hono は HEAD を GET のルートに渡し、本文を読まずに捨てる。開いたファイルを、ここで閉じる。
        if (c.req.method === "HEAD") {
          await video.cancel();
          return c.body(null, 200, VIDEO_HEADERS);
        }
        return c.body(video, 200, VIDEO_HEADERS);
      },
    )
    .get("/work-items/:id/runs/:runId/mockup", pathParams(runPath), (c) => {
      const { id, runId } = c.req.valid("param");
      const mockup = useCases.readDesignMockup(id, runId);
      if (mockup === undefined) return c.json(NOT_FOUND, 404);
      // HTML は、JSON の中の文字列としてだけ返す。`text/html` で返すと、URL を開いたときに、画面と同じオリジンで動くため。
      return c.json(mockup, 200);
    })
    .get(
      "/work-items/:id/runs/:runId/screenshots/mockup",
      pathParams(runPath),
      (c) => {
        const { id, runId } = c.req.valid("param");
        const mockup = useCases.readScreenshotMockup(id, runId);
        if (mockup === undefined) return c.json(NOT_FOUND, 404);
        // 上の `/mockup` と同じ理由で、JSON の中の文字列としてだけ返す。
        return c.json(mockup, 200);
      },
    )
    .get(
      "/work-items/:id/runs/:runId/screenshots/:screen/:width",
      pathParams(screenshotPath),
      async (c) => {
        const { id, runId, screen, width } = c.req.valid("param");
        const image = await useCases.readScreenshot(id, runId, screen, width);
        if (image === undefined) return c.json(NOT_FOUND, 404);
        return c.body(image, 200, SCREENSHOT_HEADERS);
      },
    )
    .post(
      "/work-items/:id/runs/:runId/push-approval",
      pathParams(runPath),
      jsonBody(pushApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        // この API を呼ぶのは画面である。
        const result = await useCases.approvePush(id, runId, {
          ...c.req.valid("json"),
          entry: "screen",
        });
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
          // この API を呼ぶのは画面である。デバイスの入口は、自分の値に替える(`phone-api.ts`)。
          { ...c.req.valid("json"), entry: "screen" },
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
          // この API を呼ぶのは画面である。デバイスの入口は、自分の値に替える(`phone-api.ts`)。
          { ...c.req.valid("json"), entry: "screen" },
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
      jsonBody(designApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.approveGateDocument("design", id, runId, {
          ...c.req.valid("json"),
          entry: "screen",
        });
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
          // この API を呼ぶのは画面である。デバイスの入口は、自分の値に替える(`phone-api.ts`)。
          { ...c.req.valid("json"), entry: "screen" },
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
    .post(
      "/work-items/:id/runs/:runId/mockup-redo",
      pathParams(runPath),
      jsonBody(mockupRedoBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.redoMockup(id, runId, {
          ...c.req.valid("json"),
          entry: "screen",
        });
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえる。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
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
