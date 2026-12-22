import { z } from "zod";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import { AGENT_NAME_PATTERN } from "@/server/domain/agent-telemetry";
import type { InitEvent } from "@/server/domain/extension";
import {
  CLAUDE_CODE_VERSION_PATTERN,
  MAX_MODEL_NAMES,
} from "@/server/domain/run-launch";
import type { UsageWindow } from "@/server/domain/usage-window";

// `claude -p --output-format stream-json` の1行ずつのイベントのうち、ファクトリーが読むものの形。
// 形は claude 2.1.340 で確かめた。知らない項目は読み飛ばし、版が上がって項目が増えても読めるようにする。
// 判断に要らない項目は、形が違っても行ごと捨てず、空の値に置き換える(`.catch`)。
// `system/init` と `result` の形は、作業ログ(`work-log-lines.ts`)も読む。あちらは、`type` と `subtype` だけで読む緩い読み方で、
// こちらは、判断に使う項目が欠けた行を捨てる。厳しさが違うので、形は共有しない。
// 同じ行を両方に通して、食い違いを見つけるテストは `stream-line-shapes.small.test.ts` にある。

const named = z.object({ name: z.string() });

/**
 * `system/init` の `claude_code_version` の読み方。
 *
 * 版の形の決まりは、`CLAUDE_CODE_VERSION_PATTERN`(`domain/run-launch.ts`)だけが持つ。
 * 欠けた行と、版の形でない値は、行ごと捨てず null にする。
 * 記録(`run_launches`)と、作業ログの起動の見出しが、同じ決まりで読む。画面の版と、記録の版が食い違わないため。
 */
export const claudeCodeVersionSchema = z
  .string()
  .regex(CLAUDE_CODE_VERSION_PATTERN)
  .nullable()
  .catch(null);

/**
 * `system/init` の `model` の読み方。
 *
 * 名前の形の決まりは、`AGENT_NAME_PATTERN`(`domain/agent-telemetry.ts`)だけが持つ。モデルを呼んだ記録を受けるときと同じ形である。
 * 欠けた行と、名前の形でない値は、行ごと捨てず null にする。名前は記録のためで、判断に使わない。
 */
const modelNameSchema = z
  .string()
  .regex(AGENT_NAME_PATTERN)
  .nullable()
  .catch(null);

const initSchema = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  session_id: z.string(),
  // 起動した claude の版。版は記録のためで、判断に使わない。
  claude_code_version: claudeCodeVersionSchema,
  // 動くモデルの名前。別名を渡した起動は、完全な名前になる(2.1.348 で確かめた)。存在しない名前を渡すと、渡した名前がそのまま映る。
  model: modelNameSchema,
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
  // モデルごとの使用。形は読まず、`usedModelsOf` が必要な所だけ読む。欠けても、形が違っても、行ごと捨てない。
  modelUsage: z.unknown().default(null),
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
 * @param observedAt その行を受け取った時刻。サーバーの時計の時刻を渡す。
 * @returns 時刻を `Date` にしたもの。解除の時刻と元の枠の名前は、知らされていないか形が違えば null。
 *   枠は、形が違うものと、時刻が範囲を外れたものを除き、知らされた順に並べる。解除の時刻が範囲を外れたときも null。
 */
export function toRateLimit(
  event: RateLimitStreamEvent,
  observedAt: Date,
): RateLimitInfo {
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
    observedAt,
    windows,
  };
}

function fromUnixSeconds(seconds: number): Date {
  return new Date(seconds * 1000);
}

// 範囲を外れた時刻(1e20秒など)は、不正な `Date` になる。`toISOString` が投げ、期限切れの判断もできないので、分からない時刻として扱う。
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

/**
 * `result` の `modelUsage` から、この起動が実際に呼んだモデルの名前を読む。
 *
 * `modelUsage` は、完全な名前をキーにした、セッション全体の使用である。
 * 続けたセッションでは、前の起動が呼んだモデルも載る。この起動が呼んだモデルは、`canonicalModel` を持つ項目だけである。
 * 前の起動から引き継いだ項目は、持たない(Claude Code 2.1.348 で、モデルを切り替えた続きの起動で確かめた)。
 *
 * この読み方は、確かめた形に頼る。`canonicalModel` は、約束された項目ではない。
 * 持つ項目が1つもなければ(古い claude や、形が違うとき)、推測せず、分からないものとして null を返す。
 *
 * 確かめた形の例: `{"claude-sonnet-5-5":{"costUSD":0.149},"claude-haiku-5-5":{"costUSD":0.005,"canonicalModel":"claude-haiku-5-5"}}`
 * は、`["claude-haiku-5-5"]` になる。
 *
 * @param modelUsage `result` の `modelUsage`。形は問わない。
 * @returns 名前の形(`AGENT_NAME_PATTERN`)に合う、`canonicalModel` を持つ項目のキー。現れた順で、重ねない。`MAX_MODEL_NAMES` までで、超えた分は捨てる。分からなければ null。
 */
export function usedModelsOf(modelUsage: unknown): readonly string[] | null {
  if (typeof modelUsage !== "object" || modelUsage === null) return null;
  // 配列のキーは「0」などで、名前の形に合ってしまう。形が違うものとして、分からないままにする。
  if (Array.isArray(modelUsage)) return null;
  const names: string[] = [];
  for (const [name, usage] of Object.entries(modelUsage)) {
    if (!AGENT_NAME_PATTERN.test(name)) continue;
    if (typeof usage !== "object" || usage === null) continue;
    if (
      !("canonicalModel" in usage) ||
      typeof usage.canonicalModel !== "string"
    ) {
      continue;
    }
    names.push(name);
    // 名前の数に上限を置く(`MAX_MODEL_NAMES`)。超えた分は読まない。
    if (names.length >= MAX_MODEL_NAMES) break;
  }
  return names.length === 0 ? null : names;
}

/** `result` イベントから決まる、終わり方。`usedModels` は、起動が呼んだモデル(`usedModelsOf`)。分からなければ null。 */
export type ResultJudgement =
  | {
      readonly kind: "completed";
      readonly sessionId: string;
      readonly totalCostUsd: number;
      readonly resultText: string;
      readonly structuredOutput: unknown;
      readonly usedModels: readonly string[] | null;
    }
  | {
      readonly kind: "budget_exceeded" | "error";
      readonly sessionId: string;
      readonly totalCostUsd: number;
      readonly detail: string;
      readonly usedModels: readonly string[] | null;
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
    usedModels: usedModelsOf(event.modelUsage),
  };
  if (event.subtype === BUDGET_EXCEEDED_SUBTYPE) {
    return { ...base, kind: "budget_exceeded", detail: resultDetail(event) };
  }
  if (isErrorResult(event)) {
    return { ...base, kind: "error", detail: resultDetail(event) };
  }
  return {
    ...base,
    kind: "completed",
    resultText: event.result,
    structuredOutput: event.structured_output,
  };
}

/**
 * `result` イベントが、失敗の終わりかを返す。
 *
 * `is_error` が真か、subtype が `error` で始まれば失敗である。作業ログの終わりの印も、同じ決まりで決める。
 *
 * @param event `result` イベントの `subtype` と `is_error`。
 */
export function isErrorResult(event: {
  readonly subtype: string;
  readonly is_error: boolean;
}): boolean {
  return event.is_error || event.subtype.startsWith("error");
}

function resultDetail(event: ResultStreamEvent): string {
  if (event.errors.length > 0) return event.errors.join("\n");
  if (event.result !== "") return event.result;
  return `claude ended with ${event.subtype}`;
}

/** エージェントが呼んだ道具1回。`id` は、結果(`tool_result`)と結ぶ印。入力の中身は検証していない。 */
export type ToolUse = {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
};

/**
 * 1行から読んだ、道具の動き。
 *
 * - `uses`: `assistant` の行の `tool_use`
 * - `resultIds`: `user` の行の `tool_result` が指す、`tool_use` の印
 * - `failedIds`: `resultIds` のうち、失敗の結果(`is_error`)のもの。断られた呼び出しも、動いて失敗した呼び出しも、これになる
 * - `unreadable`: 動きがあったかもしれないのに、読めなかったこと。呼ぶ側が、確かめられなかったものとして扱う
 * - `unknownTypes`: 知らない種類の行と項目の、種類の名前。診断のために、名前だけを返す(中身は返さない)
 */
export type ToolActivity = {
  readonly uses: readonly ToolUse[];
  readonly resultIds: readonly string[];
  readonly failedIds: readonly string[];
  readonly unreadable: boolean;
  readonly unknownTypes: readonly string[];
};

// 種類の名前として、ログに出してよい形。出力は、エージェントが書くので、改行や長い文字列は、名前として出さない。
const TYPE_NAME = /^[A-Za-z0-9_.-]{1,40}$/;

function typeName(type: string): string {
  return TYPE_NAME.test(type) ? type : "(unprintable)";
}

// 道具の動きを持たないと分かっている行の種類。ほかの種類の行は、動きを持つかもしれないので、読めない行として扱う。
const QUIET_LINE_TYPES: ReadonlySet<string> = new Set([
  "system",
  "result",
  "rate_limit_event",
]);

// 道具の動きを持たないと分かっている、メッセージの項目の種類。
const QUIET_ITEM_TYPES: ReadonlySet<string> = new Set([
  "text",
  "thinking",
  "redacted_thinking",
]);

const lineTypeSchema = z.object({ type: z.string() });

const messageSchema = z.object({
  message: z.object({ content: z.union([z.string(), z.array(z.unknown())]) }),
});

const itemTypeSchema = z.object({ type: z.string() });

const toolUseSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  input: z.unknown(),
});

const toolResultSchema = z.object({
  tool_use_id: z.string().min(1),
  // 形が違えば、失敗と言えないものとして扱う。動いてはならない道具の見張りが、見落とさないため。
  is_error: z.boolean().catch(false),
});

/**
 * stream-json の1行から、エージェントが呼んだ道具と、その結果を読む。
 *
 * `assistant` の行の `message.content` にある `tool_use`(`id`、`name`、`input`)と、
 * `user` の行の `message.content` にある `tool_result`(`tool_use_id`)を返す。
 * `system`(`init` と `permission_denied` を含む)、`result`、`rate_limit_event` の行と、空の行は、動きを持たない。
 * 次のものは、`unreadable` にする。動きを見落としたかもしれないためで、呼ぶ側が、確かめられなかったものとして扱う。
 * - JSON として読めない行
 * - 知らない種類の行
 * - `assistant` と `user` なのに、形が読めない行
 * - 知らない種類の項目と、形が読めない項目
 * - `assistant` にある `tool_result`、`user` にある `tool_use`
 *
 * @param line 改行を除いた1行。
 * @returns 読めた動きと、見落としたかもしれないか。
 */
export function parseToolActivity(line: string): ToolActivity {
  const none: ToolActivity = {
    uses: [],
    resultIds: [],
    failedIds: [],
    unreadable: false,
    unknownTypes: [],
  };
  if (line.trim() === "") return none;
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return { ...none, unreadable: true };
  }
  const typed = lineTypeSchema.safeParse(json);
  if (!typed.success) return { ...none, unreadable: true };
  const lineType = typed.data.type;
  if (QUIET_LINE_TYPES.has(lineType)) return none;
  if (lineType !== "assistant" && lineType !== "user") {
    return { ...none, unreadable: true, unknownTypes: [typeName(lineType)] };
  }
  const message = messageSchema.safeParse(json);
  if (!message.success) return { ...none, unreadable: true };
  const { content } = message.data.message;
  const uses: ToolUse[] = [];
  const resultIds: string[] = [];
  const failedIds: string[] = [];
  const unknownTypes: string[] = [];
  let unreadable = false;
  for (const item of typeof content === "string" ? [] : content) {
    const kind = itemTypeSchema.safeParse(item);
    if (!kind.success) {
      unreadable = true;
      continue;
    }
    if (QUIET_ITEM_TYPES.has(kind.data.type)) continue;
    if (kind.data.type === "tool_use" && lineType === "assistant") {
      const use = toolUseSchema.safeParse(item);
      if (use.success) uses.push(use.data);
      else unreadable = true;
    } else if (kind.data.type === "tool_result" && lineType === "user") {
      const result = toolResultSchema.safeParse(item);
      if (result.success) {
        resultIds.push(result.data.tool_use_id);
        if (result.data.is_error) failedIds.push(result.data.tool_use_id);
      } else unreadable = true;
    } else {
      unreadable = true;
      unknownTypes.push(typeName(kind.data.type));
    }
  }
  return { uses, resultIds, failedIds, unreadable, unknownTypes };
}
