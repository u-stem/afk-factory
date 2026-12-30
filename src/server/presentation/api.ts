import { STATUS_CODES } from "node:http";

import { type ErrorHandler, Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import type { InFlightWork } from "@/server/application/in-flight-work";
import {
  accessKeyGuard,
  type Authorize,
} from "@/server/presentation/access-key-guard";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type LogEntryError,
  writeEntryError,
} from "@/server/presentation/entry-error";
import { needsNoIdleTimeout } from "@/server/presentation/idle-timeout";
import { requestGuard } from "@/server/presentation/request-guard";
import {
  type ApiFieldError,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import { assistantRoutes } from "@/server/presentation/routes/assistant";
import { auditDefectRoutes } from "@/server/presentation/routes/audit-defects";
import { auditProposalRoutes } from "@/server/presentation/routes/audit-proposals";
import { awayRoutes } from "@/server/presentation/routes/away";
import { dataLocationRoutes } from "@/server/presentation/routes/data-location";
import { dockerRoutes } from "@/server/presentation/routes/docker";
import { factoryRoutes } from "@/server/presentation/routes/factory";
import { metricsRoutes } from "@/server/presentation/routes/metrics";
import { phoneRoutes } from "@/server/presentation/routes/phones";
import { presenceRoutes } from "@/server/presentation/routes/presence";
import { productRoutes } from "@/server/presentation/routes/products";
import { recentEffortRoutes } from "@/server/presentation/routes/recent-efforts";
import { runRoutes } from "@/server/presentation/routes/runs";
import { savedFilterRoutes } from "@/server/presentation/routes/saved-filters";
import {
  signInCodeRoutes,
  signInRoutes,
} from "@/server/presentation/routes/sign-in";
import { stageUsageRoutes } from "@/server/presentation/routes/stage-usage";
import { workItemActionRoutes } from "@/server/presentation/routes/work-item-actions";
import { workItemRoutes } from "@/server/presentation/routes/work-items";

// 例外のメッセージ、SQL、入力の中身は含めない。
const INTERNAL_SERVER_ERROR = { error: "Internal Server Error" } as const;

// 標準の状態の文言にない状態に付ける本文。
const FALLBACK_MESSAGE = "Request Failed";

/** `createApi` に渡す選択。 */
type ApiOptions = {
  /** 要求の検査。省くと、この Mac の画面の検査(`requestGuard`)である。デバイスの入口だけが、自分の検査を渡す。 */
  readonly guard?: MiddlewareHandler;
  /**
   * アクセスキーを確かめる関数。渡すと、サインインの2つのルートを除くすべての要求に、鍵を求める。
   * 省くのは、鍵を求めない見本の画面(`AFKTORY_OPEN_ACCESS`)とテストだけである。
   */
  readonly authorize?: Authorize | undefined;
  /**
   * Bun.serve の idleTimeout を、長く待つ要求だけ外す口。どれも、検査と鍵の確かめを通った後に呼ぶ。`/mcp` と同じ決め方である。
   *
   * - `needsNoIdleTimeout` の要求は、鍵を確かめた後に呼ぶ
   * - 登録の前の確かめと、アシスタントへの質問の要求は、本文を読んで検証し終えた後に呼ぶ。
   *   本文を読む間は、通常の idleTimeout が掛かったままなので、本文を少しずつ送って、接続を握り続けることはできない
   */
  readonly liftIdleTimeout?: (request: Request) => void;
  /**
   * 状態を変える要求(GET と HEAD 以外)が動いている間を、数える口。
   * 更新の前の確かめ(`Factory.inFlight`)が、要求の途中で子のプロセスがない間も、動いているとみなすために使う。
   * 読むだけの要求は数えない。ファクトリーの状態を読み直す要求が、自分を数えないため。
   */
  readonly inFlight?: Pick<InFlightWork, "begin">;
  /** 想定外の例外を書く口。省くと、標準エラーに書くだけで、内部エラーの件数に入れない。 */
  readonly logError?: LogEntryError;
};

// 読むだけの要求の方法。数えない。
const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * ルートが投げた例外を、答えにする関数を作る。デバイスの入口(`phone-api.ts`)も、同じものを使う。
 *
 * @param logError 想定外の例外を書く口。
 * @returns Hono の `onError` に渡す関数。
 */
export function apiErrorHandler(logError: LogEntryError): ErrorHandler {
  return (error, c) => {
    // API で 400 の HTTPException を投げるのは、hono/validator だけである。
    // 本文を JSON か multipart として読めなかったときと、`Content-Type` に複数の値があるときに投げる。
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
    logError("Unexpected error in the API:", error);
    return c.json(INTERNAL_SERVER_ERROR, 500);
  };
}

/**
 * `/api` の下の Hono のアプリを作る。
 *
 * 先頭の middleware でリクエストを検査する。次に、サインインの2つのルート(`signInRoutes`)を除いて、アクセスキーを確かめる。
 * 鍵のない要求は、ないパスでも 401 になる。鍵のある要求の、未知のパスは JSON の 404 を返す。
 * 400 以外の HTTPException は、その状態と、状態ごとに固定の文言の JSON を返す。
 * それ以外の予期しない例外は、中身を出さずに固定の JSON の 500 を返す。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `Bun.serve` の `/api` と `/api/*` から `fetch` を呼ぶアプリ。
 */
export function createApi(useCases: ApiUseCases, options: ApiOptions = {}) {
  const logError = options.logError ?? writeEntryError;
  const base = new Hono().basePath("/api");
  base.use(options.guard ?? requestGuard);
  // サインインのルートは、鍵の確かめより前に足す。先に答えるルートには、後の middleware が掛からない。
  const app = base.route("/", signInRoutes(useCases));
  if (options.authorize !== undefined) {
    app.use(accessKeyGuard(options.authorize));
  }
  const liftIdleTimeout = options.liftIdleTimeout;
  if (liftIdleTimeout !== undefined) {
    // 鍵の確かめより後に置く。鍵のない相手の要求は、通常の idleTimeout のままにする。
    app.use(async (c, next) => {
      if (needsNoIdleTimeout(c.req.method, new URL(c.req.url).pathname)) {
        liftIdleTimeout(c.req.raw);
      }
      return next();
    });
  }
  const inFlight = options.inFlight;
  if (inFlight !== undefined) {
    // 検査を通った、状態を変える要求を、答えを返し終えるまで数える。例外で終わっても、数え終える。
    app.use(async (c, next) => {
      if (READ_METHODS.has(c.req.method)) return next();
      const end = inFlight.begin();
      try {
        await next();
      } finally {
        end();
      }
    });
  }
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError(apiErrorHandler(logError));

  // ルートは、リソースごとの小さなアプリに分け、ここで1つの式でつなげる。RPC の型を後で取り出せるようにするため。
  // `use` を `route` より先に置くので、先頭の middleware は、どの小さなアプリのルートにも掛かる。
  // 小さなアプリは `onError` を持たない。持つと、そのアプリのルートの例外が、ここの `onError` に届かなくなる。
  // 小さなアプリは、`/api` を除いた全体のパスを持ち、`/` に束ねる。分類表や文書が書くパスと、同じ文字列で探せる。
  // 並びが意味を持つのは、1つの小さなアプリの中だけである(`/work-items/done` は `/work-items/:id` より先)。
  return app
    .route("/", workItemRoutes(useCases, liftIdleTimeout))
    .route("/", productRoutes(useCases))
    .route("/", factoryRoutes(useCases))
    .route("/", awayRoutes(useCases))
    .route("/", dataLocationRoutes(useCases))
    .route("/", dockerRoutes(useCases))
    .route("/", recentEffortRoutes(useCases))
    .route("/", stageUsageRoutes(useCases))
    .route("/", metricsRoutes(useCases))
    .route("/", auditProposalRoutes(useCases))
    .route("/", auditDefectRoutes(useCases))
    .route("/", workItemActionRoutes(useCases))
    .route("/", runRoutes(useCases))
    .route("/", signInCodeRoutes(useCases))
    .route("/", phoneRoutes(useCases))
    .route("/", savedFilterRoutes(useCases))
    .route("/", presenceRoutes(useCases))
    .route("/", assistantRoutes(useCases, liftIdleTimeout));
}

/** Hono RPC の型。`client/features/<機能名>/api/` だけが `import type` で参照する。 */
export type AppType = ReturnType<typeof createApi>;
