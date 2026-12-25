import {
  type McpServer,
  ProtocolErrorCode,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import type { LogEntryError } from "@/server/presentation/entry-error";

/** `serveStatelessMcp` の選択。 */
export type StatelessMcpOptions = {
  /** 1つの要求を処理する時間の上限(ミリ秒)。超えたら、結果を待たずに JSON-RPC の誤りを返す。 */
  readonly deadlineMs: number;
  /**
   * リクエストの検査を通り、本文を読み終えた後に呼ぶ。Bun.serve の idleTimeout を、この要求だけ外すために使う。
   * 本文を読む間は、通常の idleTimeout が掛かったままなので、本文を少しずつ送って、接続を握り続けることはできない。
   */
  readonly liftIdleTimeout?: ((request: Request) => void) | undefined;
  /** 想定外の例外を書く口。 */
  readonly logError: LogEntryError;
};

// 時間の上限を超えた誤りの番号。仕様の番号ではなく、SDK の定数にもないので、ここに持つ。
const REQUEST_TIMEOUT_CODE = -32001;

/**
 * JSON-RPC の誤りの応答。`id` は、要求の `id` が分かるときだけ入れる。
 *
 * @param status HTTP の状態。
 * @param code JSON-RPC の誤りの番号。
 * @param message 誤りの文。
 * @param id 要求の `id`。分からなければ null。
 * @param headers 応答に足すヘッダー。
 */
export function jsonRpcError(
  status: 400 | 401 | 504,
  code: number,
  message: string,
  id: string | number | null = null,
  headers: HeadersInit = {},
): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id },
    { status, headers },
  );
}

const requestId = z.object({ id: z.union([z.string(), z.number()]) });

// 本文を読んで、JSON として解く。バッチは受けない。
// SDK に渡す前に読むのは、バッチの中の `tools/call` と、同じ id の `notifications/cancelled` が答えを持たなくなり、
// idleTimeout を外した接続とサーバーを握り続けるため。
async function readJsonRpcBody(
  request: Request,
): Promise<
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly response: Response }
> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return {
      ok: false,
      response: jsonRpcError(
        400,
        ProtocolErrorCode.ParseError,
        "Parse error: Invalid JSON",
      ),
    };
  }
  if (Array.isArray(body)) {
    return {
      ok: false,
      response: jsonRpcError(
        400,
        ProtocolErrorCode.InvalidRequest,
        "Invalid Request: batches are not supported",
      ),
    };
  }
  return { ok: true, body };
}

// 閉じるのに失敗しても、作った応答は変えない。ログにだけ出す。
async function closeQuietly(
  server: McpServer,
  logError: LogEntryError,
): Promise<void> {
  try {
    await server.close();
  } catch (error) {
    logError("Failed to close the MCP server:", error);
  }
}

/**
 * 1つの MCP の要求を、状態を持たずに処理する。`/mcp` と、エージェントに渡す入口が使う。
 *
 * 本文は SDK に渡す前に自分で読む。JSON でなければ、バッチなら、JSON-RPC の誤りで断る。
 * サーバーとトランスポートは要求ごとに作り、返したら閉じる。トランスポートは、状態を持たない形では、要求をまたいで使えないため。
 * 処理には時間の上限を掛ける。超えたら、結果を待たずに誤りを返す。呼んだユースケースは止められないので、そのまま終わるまで動く。
 *
 * 接続が切れたことは、要求の合図(`request.signal`)で知る。作る関数に渡すので、長いツールは、これで途中をやめられる。
 * 状態を持たない入口では、MCP の取り消しの通知(`notifications/cancelled`)は別のサーバーに届くので、ツールの合図は出ない。
 * 全部のツールを閉じる形にはしない。サーバーを閉じると、ほかのツールの呼び出しにも影響が出るため。
 *
 * @param request リクエストの検査を通った POST。
 * @param createServer ツールを登録したサーバーを、要求ごとに作る関数。要求の合図を受ける。
 * @param options 時間の上限と、idleTimeout を外す関数と、想定外の例外を書く口。
 * @returns JSON で返す応答。
 */
export async function serveStatelessMcp(
  request: Request,
  createServer: (httpSignal: AbortSignal) => McpServer,
  options: StatelessMcpOptions,
): Promise<Response> {
  const read = await readJsonRpcBody(request);
  if (!read.ok) return read.response;
  // 検査を通り、本文を読み終えた。ここから先は、ツールの待ちで長引くので、idleTimeout を外す。
  options.liftIdleTimeout?.(request);

  const server = createServer(request.signal);
  // ツールを登録すると、一覧の変更の通知を出す宣言が入る。状態を持たず、通知の流れもないので、出さない。
  server.server.registerCapabilities({ tools: { listChanged: false } });
  // セッションの ID の生成関数を渡さないと、状態を持たない形になる。
  // JSON で返す。ツールの結果は1つで、通知の流れが要らないため。
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await server.connect(transport);
    const timedOut = new Promise<Response>((resolve) => {
      timer = setTimeout(() => {
        const id = requestId.safeParse(read.body);
        resolve(
          jsonRpcError(
            504,
            REQUEST_TIMEOUT_CODE,
            "Request timed out",
            id.success ? id.data.id : null,
          ),
        );
      }, options.deadlineMs);
    });
    return await Promise.race([
      transport.handleRequest(request, { parsedBody: read.body }),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
    await closeQuietly(server, options.logError);
  }
}
