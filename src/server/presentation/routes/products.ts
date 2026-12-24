import { Hono } from "hono";

import type { ExtensionRepositoryFieldError } from "@/server/domain/extension-repository";
import type { ProductIssueLabelFieldError } from "@/server/domain/issue-label";
import type { ProductFieldError } from "@/server/domain/product";
import type {
  ExtensionFieldError,
  RepositoryFieldError,
} from "@/server/domain/repository";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type ApiFieldError,
  conflict,
  type InvalidType,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import {
  toCandidateListResponse,
  toProductResponse,
  toProductSummaryResponse,
  toScheduledCheckResponse,
} from "@/server/presentation/responses/products";
import {
  jsonBody,
  pathParams,
  queryParams,
} from "@/server/presentation/routes/validators";
import { emptyBody, idPath } from "@/server/presentation/schemas/common";
import {
  addRepositoryBody,
  clearExtensionBody,
  createExtensionRepositoryBody,
  productIssueLabelBody,
  productNameBody,
  productRunLimitsBody,
  removeRepositoryBody,
  repositoryCandidatesQuery,
  repositoryPath,
  restoreRepositoryBody,
  saveScheduledCheckBody,
  scheduledCheckPath,
  setExtensionBody,
} from "@/server/presentation/schemas/products";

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

/**
 * プロダクトと、そのリポジトリと拡張リポジトリのルート。GitHub のリポジトリの候補も含む。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function productRoutes(useCases: ApiUseCases) {
  return (
    new Hono()
      .get("/products", (c) =>
        c.json(
          { items: useCases.listProducts().map(toProductSummaryResponse) },
          200,
        ),
      )
      .get("/repository-setups", (c) => {
        // 追加のダイアログが、リポジトリに合う種別だけを選べるようにし、追加と編集のダイアログが、録画の欄を出すかを決める読み取り。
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
          const errors: readonly ApiProductIssueLabelFieldError[] =
            result.errors;
          return c.json({ errors }, 400);
        },
      )
      .put(
        "/products/:id/run-limits",
        pathParams(idPath),
        jsonBody(productRunLimitsBody),
        (c) => {
          const result = useCases.setProductRunLimits(
            c.req.valid("param").id,
            c.req.valid("json"),
          );
          if (result.ok) return c.body(null, 204);
          if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        },
      )
      .delete("/products/:id", pathParams(idPath), (c) => {
        const result = useCases.deleteProduct(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
        }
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
          // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
          switch (result.reason) {
            case "confirm_required":
              return c.json(
                {
                  code: "confirm_required" as const,
                  workItemCount: result.workItemCount,
                },
                409,
              );
            case "in_use":
              return c.json(REPOSITORY_IN_USE, 409);
            case "not_found":
              return c.json(NOT_FOUND, 404);
          }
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
          // 新しい作業の開始を止めている(更新の準備)。何も作っていない。結んでいるときと同じに、今の状態とのぶつかりなので 409 にする。
          if (result.reason === "factory_held") {
            return c.json({ code: "factory_held" as const }, 409);
          }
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
          // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
          switch (result.reason) {
            case "not_found":
              return c.json(NOT_FOUND, 404);
            case "changed":
              // 結んでいるものが、外すつもりのものと違う。今の状態とのぶつかりなので 409 にする。
              return c.json(EXTENSION_CHANGED, 409);
          }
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
      .get("/products/:id/scheduled-checks", pathParams(idPath), (c) => {
        const checks = useCases.listScheduledChecks(c.req.valid("param").id);
        if (checks === undefined) return c.json(NOT_FOUND, 404);
        return c.json({ items: checks.map(toScheduledCheckResponse) }, 200);
      })
      .post(
        "/products/:id/scheduled-checks/refresh",
        pathParams(idPath),
        jsonBody(emptyBody),
        async (c) => {
          const result = await useCases.refreshScheduledChecks(
            c.req.valid("param").id,
          );
          if (result.ok) return c.body(null, 204);
          if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
          // gh で問い合わせられないのは、手元の環境の問題なので、503 にする(リポジトリの「再確認」と同じ形)。
          return c.json({ code: result.failure }, 503);
        },
      )
      .put(
        "/products/:id/scheduled-checks",
        pathParams(idPath),
        jsonBody(saveScheduledCheckBody),
        async (c) => {
          const result = await useCases.saveScheduledCheck(
            c.req.valid("param").id,
            c.req.valid("json"),
          );
          if (result.ok) return c.body(null, 204);
          if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
          if (result.reason === "invalid") {
            const errors: readonly ApiFieldError[] = result.errors;
            return c.json({ errors }, 400);
          }
          if (result.reason === "unavailable") {
            return c.json({ code: result.failure }, 503);
          }
          return c.json(conflict(result.reason), 409);
        },
      )
      .delete(
        "/products/:id/scheduled-checks/:checkId",
        pathParams(scheduledCheckPath),
        (c) => {
          const { id, checkId } = c.req.valid("param");
          const result = useCases.deleteScheduledCheck(id, checkId);
          if (result.ok) return c.body(null, 204);
          return c.json(NOT_FOUND, 404);
        },
      )
      // 頼みを受けるだけで、流し終わるのを待たない。
      .post(
        "/products/:id/scheduled-checks/:checkId/run",
        pathParams(scheduledCheckPath),
        jsonBody(emptyBody),
        (c) => {
          const { id, checkId } = c.req.valid("param");
          const result = useCases.requestScheduledCheck(id, checkId);
          if (result.ok) return c.body(null, 204);
          if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
          return c.json(conflict(result.reason), 409);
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
  );
}
