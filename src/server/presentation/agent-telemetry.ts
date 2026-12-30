import { type Context, Hono } from "hono";
import { z } from "zod";

import type { RecordAgentTelemetry } from "@/server/application/record-agent-telemetry";
import {
  AGENT_TELEMETRY_ATTRIBUTE_KEYS,
  AGENT_TELEMETRY_PATH,
  AGENT_TELEMETRY_RECORDS_PER_REQUEST,
  type AgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";
import { bearerToken } from "@/server/presentation/bearer-token";
import {
  type LogEntryError,
  writeEntryError,
} from "@/server/presentation/entry-error";
import { agentRequestGuard } from "@/server/presentation/request-guard";

// OTLP/HTTP の JSON(`ExportLogsServiceRequest`)のうち、読む部分だけの形。
// 知らない鍵は読み飛ばす。空の配列は、JSON では省かれることがあるので、省いてよい。
// 属性の値は、型ごとの鍵(`stringValue`、`intValue`、`doubleValue`)の1つで運ばれる。
// 整数(`intValue`)は、JSON の数でも、10進数の文字列でも運ばれる。
// 1つの値の形が違っても、要求ぜんたいは断らない。形が違う値は、読めない値として扱う(`catch`)。
// 断るのは、本文が JSON でないときと、入れ物(`resourceLogs`、`scopeLogs`、`logRecords`)の形が違うときだけである。
const attributeValue = z
  .looseObject({
    stringValue: z.string().optional().catch(undefined),
    intValue: z.union([z.number(), z.string()]).optional().catch(undefined),
    doubleValue: z.number().optional().catch(undefined),
  })
  .catch({});
const attribute = z
  .looseObject({ key: z.string(), value: attributeValue.default({}) })
  .nullable()
  .catch(null);
const logRecord = z
  .looseObject({
    body: z
      .looseObject({ stringValue: z.string().optional().catch(undefined) })
      .optional()
      .catch(undefined),
    attributes: z.array(attribute).catch([]),
  })
  .nullable()
  .catch(null);
const exportRequest = z.looseObject({
  resourceLogs: z
    .array(
      z.looseObject({
        scopeLogs: z
          .array(z.looseObject({ logRecords: z.array(logRecord).default([]) }))
          .default([]),
      }),
    )
    .default([]),
});

type LogRecord = NonNullable<z.infer<typeof logRecord>>;

// 読む属性の名前。これ以外の属性は、値を見ない。
const ALLOWED_KEYS: ReadonlySet<string> = new Set(
  AGENT_TELEMETRY_ATTRIBUTE_KEYS,
);

// イベントの名前の、本文の前置き。属性の `event.name` がなければ、本文の `claude_code.<名前>` から取る。
const BODY_NAME_PREFIX = "claude_code.";

// ISO 8601 の日時だけを受ける。`Date.parse` は、`12345` のような文も日付に読むため。
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T/;

// 10進数の整数だけを数にする。安全な整数でなければ、読まない。
function parseDecimalInteger(text: string): number | null {
  if (!/^-?\d{1,16}$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
}

// 属性の値を、文字列か数にする。読めなければ null。
// `event.timestamp` は、ISO 8601 の文字列を、エポックからのミリ秒にする(domain は `Date` を使わないため)。
function valueOf(
  key: string,
  value: z.infer<typeof attributeValue>,
): string | number | null {
  if (key === "event.timestamp") {
    if (
      value.stringValue === undefined ||
      !TIMESTAMP_PATTERN.test(value.stringValue)
    ) {
      return null;
    }
    const time = Date.parse(value.stringValue);
    return Number.isNaN(time) ? null : time;
  }
  if (value.stringValue !== undefined) return value.stringValue;
  if (typeof value.intValue === "number") return value.intValue;
  if (typeof value.intValue === "string") {
    return parseDecimalInteger(value.intValue);
  }
  return value.doubleValue ?? null;
}

// ログの1件から、イベントの名前と、読む属性だけを取る。同じ鍵が重なれば、先のものを使う。
function eventOf(record: LogRecord): AgentTelemetryEvent {
  const attributes: Record<string, string | number> = {};
  let name: string | undefined;
  for (const entry of record.attributes) {
    if (entry === null) continue;
    const { key, value } = entry;
    if (key === "event.name") {
      name ??= value.stringValue;
    } else if (ALLOWED_KEYS.has(key) && !(key in attributes)) {
      const read = valueOf(key, value);
      if (read !== null) attributes[key] = read;
    }
  }
  const body = record.body?.stringValue;
  const fromBody = body?.startsWith(BODY_NAME_PREFIX)
    ? body.slice(BODY_NAME_PREFIX.length)
    : undefined;
  return { name: name ?? fromBody ?? "", attributes };
}

// 401 の答え。トークンがないときも、使えないときも、同じにする。
function unauthorized(c: Context) {
  return c.json({ error: "Unauthorized" }, 401, {
    "WWW-Authenticate": "Bearer",
  });
}

/**
 * エージェントが送る OpenTelemetry のログを受ける入口の、Hono のアプリを作る。
 *
 * 受けるのは、OTLP/HTTP の JSON だけである。Claude Code が `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` に、そのまま POST する。
 * 先頭の middleware で、API と同じリクエストの検査を行う。POST 以外は 405 を返す。
 * 次の順に確かめ、合わなければ、その先へ進まない。
 * 1. `Authorization: Bearer <トークン>` の形。なければ、本文を読まずに 401
 * 2. トークンが、開いている起動のものか。メモリだけで確かめ、違えば、本文を読まずに 401
 * 3. 本文を読み、形を確かめる。JSON でないか、入れ物の形が違えば 400
 * 4. ユースケースが、もう一度トークンを引く。本文を読む間に起動が終わっていれば 401
 * 本文は、返さず、ログにも出さない。
 * 1つの値の形が違っても、要求は断らない。その値は、読めない値として扱う。
 * 1つの要求で読むログは、`AGENT_TELEMETRY_RECORDS_PER_REQUEST` 件までである。
 * 読むのは、許した属性(`AGENT_TELEMETRY_ATTRIBUTE_KEYS`)だけである。ほかの属性の値は、見ない。
 * 受けた分は、残した数によらず、`200` と空の JSON を返す。送り手は、残さなかった理由を知らなくてよい。
 *
 * @param telemetry 受けたイベントを、起動の記録にするユースケース。
 * @param logError 想定外の例外を書く口。省くと、標準エラーに書くだけで、内部エラーの件数に入れない。
 * @returns `Bun.serve` の `AGENT_TELEMETRY_PATH` から `fetch` を呼ぶアプリ。
 */
export function createAgentTelemetry(
  telemetry: RecordAgentTelemetry,
  logError: LogEntryError = writeEntryError,
) {
  const app = new Hono();
  app.use(agentRequestGuard);
  app.onError((error, c) => {
    // 本文と、例外のメッセージは、返さない。ログには、例外だけを出す。
    logError("Unexpected error in the agent telemetry entry:", error);
    return c.json({ error: "Internal Server Error" }, 500);
  });
  app.post(AGENT_TELEMETRY_PATH, async (c) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (token === null) return unauthorized(c);
    // 知らない送り手の本文は、読まない。ここでは、メモリだけで確かめる。
    if (!telemetry.authorize(token)) return unauthorized(c);
    const parsed = exportRequest.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "Bad Request" }, 400);
    const events: AgentTelemetryEvent[] = [];
    for (const resource of parsed.data.resourceLogs) {
      for (const scope of resource.scopeLogs) {
        for (const record of scope.logRecords) {
          // 読むのは、要求ごとの上限までにする。残りは、読み飛ばす。要求は、そのまま受ける。
          if (events.length >= AGENT_TELEMETRY_RECORDS_PER_REQUEST) break;
          if (record !== null) events.push(eventOf(record));
        }
      }
    }
    // 本文を読む間に、起動が終わっているかもしれない。ユースケースが、もう一度確かめる。
    if (!telemetry.record({ token, events }).ok) return unauthorized(c);
    return c.json({});
  });
  app.all(AGENT_TELEMETRY_PATH, (c) =>
    c.json({ error: "Method Not Allowed" }, 405, { Allow: "POST" }),
  );
  return app;
}
