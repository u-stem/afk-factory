import { z } from "zod";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { InitEvent } from "@/server/domain/extension";
import type { UsageWindow } from "@/server/domain/usage-window";

// `claude -p --output-format stream-json` の1行ずつのイベントのうち、ファクトリーが読むものの形。
// 形は claude 2.1.340 で確かめた。知らない項目は読み飛ばし、版が上がって項目が増えても読めるようにする。
// 判断に要らない項目は、形が違っても行ごと捨てず、空の値に置き換える(`.catch`)。

const named = z.object({ name: z.string() });

const initSchema = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  session_id: z.string(),
  tools: z.array(z.string()),
  mcp_servers: z.array(named),
  plugins: z.array(named),
  skills: z.array(z.string()),
  agents: z.array(z.string()),
  permissionMode: z.string(),
});

const windowSchema = z.object({
  utilization: z.number(),
  // Unix 秒。
  resetsAt: z.number(),
});

const rateLimitSchema = z.object({
  type: z.literal("rate_limit_event"),
  rate_limit_info: z.object({
    status: z.string(),
    // Unix 秒。拒否のイベントでも欠けうるので、行ごと捨てない。
    resetsAt: z.number().nullable().catch(null),
    // `status` と `resetsAt` が指す枠の名前。
    rateLimitType: z.string().nullable().catch(null),
    // 枠の名前はアカウントのプランで変わるので、決め打ちせずに全部読む。形が違う枠は、1つずつ null にして捨てる。
    unifiedWindows: z
      .record(z.string(), windowSchema.nullable().catch(null))
      .catch({}),
  }),
});

const resultSchema = z.object({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean(),
  session_id: z.string(),
  // セッションの合計。`--resume` で続けると、前の起動の分を含む。
  total_cost_usd: z.number(),
  // 失敗の結果には、本文がない。
  result: z.string().catch(""),
  // `--json-schema` を渡したときだけある。
  structured_output: z.unknown().default(null),
  errors: z.array(z.string()).catch([]),
});

const streamEventSchema = z.union([initSchema, rateLimitSchema, resultSchema]);

/** 起動時の `system/init` イベント。 */
type InitStreamEvent = z.infer<typeof initSchema>;
/** 利用の上限の状態を知らせる `rate_limit_event`。 */
type RateLimitStreamEvent = z.infer<typeof rateLimitSchema>;
/** 最後の `result` イベント。 */
type ResultStreamEvent = z.infer<typeof resultSchema>;
/** ファクトリーが読むイベント。 */
type StreamEvent = z.infer<typeof streamEventSchema>;

// 予算を使い切ったときの `result` の subtype。
const BUDGET_EXCEEDED_SUBTYPE = "error_max_budget_usd";

/**
 * stream-json の1行を読む。
 *
 * @param line 改行を除いた1行。
 * @returns `system/init`、`rate_limit_event`、`result` のどれか。ほかのイベントと、壊れた行は undefined。
 */
export function parseStreamLine(line: string): StreamEvent | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = streamEventSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

/**
 * `system/init` イベントを、突き合わせに使う形にする。
 *
 * @param event 読んだ `system/init` イベント。
 * @returns MCP サーバーと plugin は、名前だけにしたもの。
 */
export function toInitEvent(event: InitStreamEvent): InitEvent {
  return {
    tools: event.tools,
    mcpServers: event.mcp_servers.map((server) => server.name),
    plugins: event.plugins.map((plugin) => plugin.name),
    skills: event.skills,
    agents: event.agents,
    permissionMode: event.permissionMode,
  };
}

/**
 * `rate_limit_event` を、利用の上限の状態にする。
 *
 * @param event 読んだ `rate_limit_event`。
 * @returns 時刻を `Date` にしたもの。解除の時刻と元の枠の名前は、知らされていないか形が違えば null。
 *   枠は、形が違うものと、時刻が範囲を外れたものを除き、知らされた順に並べる。解除の時刻が範囲を外れたときも null。
 */
export function toRateLimit(event: RateLimitStreamEvent): RateLimitInfo {
  const info = event.rate_limit_info;
  const windows: UsageWindow[] = [];
  for (const [key, window] of Object.entries(info.unifiedWindows)) {
    if (window === null) continue;
    const resetsAt = fromUnixSeconds(window.resetsAt);
    if (!isValidDate(resetsAt)) continue;
    windows.push({ key, utilization: window.utilization, resetsAt });
  }
  const resetsAt =
    info.resetsAt === null ? null : fromUnixSeconds(info.resetsAt);
  return {
    status: info.status,
    resetsAt: resetsAt !== null && isValidDate(resetsAt) ? resetsAt : null,
    limitType: info.rateLimitType,
    windows,
  };
}

function fromUnixSeconds(seconds: number): Date {
  return new Date(seconds * 1000);
}

// 範囲を外れた時刻(1e20 秒など)は、不正な `Date` になる。`toISOString` が投げ、期限切れの判断もできないので、分からない時刻として扱う。
function isValidDate(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

/**
 * 利用の上限に達したかを返す。
 *
 * `rejected` だけを上限とみなす。`allowed_warning` は、使用率が閾値を超えただけで、まだ使えるため。
 *
 * @param info 最後に知らされた状態。
 */
export function isUsageLimited(info: RateLimitInfo): boolean {
  return info.status === "rejected";
}

/** `result` イベントから決まる、終わり方。 */
export type ResultJudgement =
  | {
      readonly kind: "completed";
      readonly sessionId: string;
      readonly totalCostUsd: number;
      readonly resultText: string;
      readonly structuredOutput: unknown;
    }
  | {
      readonly kind: "budget_exceeded" | "error";
      readonly sessionId: string;
      readonly totalCostUsd: number;
      readonly detail: string;
    };

/**
 * `result` イベントから、終わり方を決める。
 *
 * 予算を使い切った subtype は `budget_exceeded`、`is_error` か `error` で始まる subtype は `error`、ほかは `completed` にする。
 *
 * @param event 読んだ `result` イベント。
 * @returns 終わり方。失敗の説明は、`errors`、本文、subtype の順に、最初にあるものを使う。
 */
export function judgeResult(event: ResultStreamEvent): ResultJudgement {
  const base = {
    sessionId: event.session_id,
    totalCostUsd: event.total_cost_usd,
  };
  if (event.subtype === BUDGET_EXCEEDED_SUBTYPE) {
    return { ...base, kind: "budget_exceeded", detail: resultDetail(event) };
  }
  if (event.is_error || event.subtype.startsWith("error")) {
    return { ...base, kind: "error", detail: resultDetail(event) };
  }
  return {
    ...base,
    kind: "completed",
    resultText: event.result,
    structuredOutput: event.structured_output,
  };
}

function resultDetail(event: ResultStreamEvent): string {
  if (event.errors.length > 0) return event.errors.join("\n");
  if (event.result !== "") return event.result;
  return `claude ended with ${event.subtype}`;
}

/** エージェントが呼んだ道具1回。入力の中身は検証していない。 */
export type ToolUse = {
  readonly name: string;
  readonly input: unknown;
};

/** 1行から読んだ、道具の呼び出し。`unreadable` は、呼び出しがあったかもしれないのに、形が読めなかったこと。 */
export type ToolUses = {
  readonly uses: readonly ToolUse[];
  readonly unreadable: boolean;
};

const lineTypeSchema = z.object({ type: z.string() });

const assistantMessageSchema = z.object({
  type: z.literal("assistant"),
  message: z.object({ content: z.array(z.unknown()) }),
});

const contentTypeSchema = z.object({ type: z.string() });

const toolUseSchema = z.object({
  type: z.literal("tool_use"),
  name: z.string(),
  input: z.unknown(),
});

/**
 * stream-json の1行から、エージェントが呼んだ道具を読む。
 *
 * `assistant` のイベントの `message.content` にある、`tool_use` の項目だけを返す。ほかのイベントは、呼び出しを持たないので、空を返す。
 * 空の行は、呼び出しを持たない。
 * JSON として読めない行と、`assistant` なのに形が読めない行と、形が読めない `tool_use` の項目は、`unreadable` にする。
 * 呼び出しを見落としたかもしれないためで、呼ぶ側が、確かめられなかったものとして扱う。
 *
 * @param line 改行を除いた1行。
 * @returns 読めた呼び出しと、見落としたかもしれないか。
 */
export function parseToolUses(line: string): ToolUses {
  if (line.trim() === "") return { uses: [], unreadable: false };
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return { uses: [], unreadable: true };
  }
  const typed = lineTypeSchema.safeParse(json);
  if (!typed.success) return { uses: [], unreadable: true };
  if (typed.data.type !== "assistant") return { uses: [], unreadable: false };
  const message = assistantMessageSchema.safeParse(json);
  if (!message.success) return { uses: [], unreadable: true };
  const uses: ToolUse[] = [];
  let unreadable = false;
  for (const item of message.data.message.content) {
    const kind = contentTypeSchema.safeParse(item);
    if (!kind.success || kind.data.type !== "tool_use") continue;
    const use = toolUseSchema.safeParse(item);
    if (use.success) uses.push({ name: use.data.name, input: use.data.input });
    else unreadable = true;
  }
  return { uses, unreadable };
}
