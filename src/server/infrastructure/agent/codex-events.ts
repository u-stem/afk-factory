import { z } from "zod";

// `codex exec --json` の1行ずつのイベントのうち、起動と作業ログが読むものの形。
// 形は codex 0.180.0 で確かめた。知らない項目は読み飛ばす。知らない種類は、種類の名前を残す。

const commandSchema = z.object({
  type: z.literal("command_execution"),
  id: z.string(),
  command: z.string(),
  aggregated_output: z.string().catch(""),
  exit_code: z.number().nullable().catch(null),
});

const mcpCallSchema = z.object({
  type: z.literal("mcp_tool_call"),
  id: z.string(),
  server: z.string(),
  tool: z.string(),
  arguments: z.unknown(),
  result: z
    .object({ content: z.array(z.unknown()) })
    .nullish()
    .catch(null),
  error: z.object({ message: z.string() }).nullish().catch(null),
  status: z.string().catch(""),
});

// 1回の書き換えが、いくつものファイルを持つ。
const fileChangeSchema = z.object({
  type: z.literal("file_change"),
  id: z.string(),
  changes: z.array(z.object({ path: z.string(), kind: z.string() })),
  status: z.string().catch(""),
});

const itemSchema = z.discriminatedUnion("type", [
  commandSchema,
  mcpCallSchema,
  fileChangeSchema,
  z.object({
    type: z.literal("agent_message"),
    id: z.string(),
    text: z.string(),
  }),
  z.object({ type: z.literal("reasoning"), id: z.string(), text: z.string() }),
  // Web の検索。`query` は、ページを開いたときは、その URL になる。天気などを尋ねたときは、空になる。
  z.object({
    type: z.literal("web_search"),
    id: z.string(),
    query: z.string(),
  }),
  // 道具をまとめて呼ぶ、外側の呼び出し。中の呼び出しは、別の項目で届く。
  z.object({ type: z.literal("tool_call"), id: z.string() }),
  z.object({ type: z.literal("todo_list"), id: z.string() }),
  // 途中の知らせ。起動の失敗は `turn.failed` で届く。
  z.object({ type: z.literal("error"), id: z.string() }),
]);

/** 出力の項目。文、考え、コマンド、MCP の呼び出しなど。 */
export type CodexItem = z.infer<typeof itemSchema>;

/** codex が知らせる、使ったトークン数。出力と、セッションの記録が、同じ形で書く。 */
export const codexTokensSchema = z
  .object({
    input_tokens: z.number(),
    cached_input_tokens: z.number().catch(0),
    cache_write_input_tokens: z.number().catch(0),
    output_tokens: z.number(),
  })
  .transform((usage) => ({
    inputTokens: usage.input_tokens,
    cachedInputTokens: usage.cached_input_tokens,
    cacheWriteInputTokens: usage.cache_write_input_tokens,
    outputTokens: usage.output_tokens,
  }));

const eventSchema = z.discriminatedUnion("type", [
  // 起動の引数に置く値なので、形を確かめる。
  z.object({ type: z.literal("thread.started"), thread_id: z.uuid() }),
  z.object({ type: z.literal("turn.started") }),
  z.object({ type: z.literal("turn.completed"), usage: codexTokensSchema }),
  z.object({
    type: z.literal("turn.failed"),
    error: z.object({ message: z.string() }),
  }),
  // つなぎ直しの途中でも届く。起動の失敗は `turn.failed` で届く。
  z.object({ type: z.literal("error"), message: z.string() }),
  z.object({
    type: z.enum(["item.started", "item.updated", "item.completed"]),
    item: itemSchema,
  }),
]);

/** 出力の1行。`unknown` は、知らない種類か、形が合わない行。 */
type CodexEvent =
  | z.infer<typeof eventSchema>
  | { readonly type: "unknown"; readonly name: string };

// 種類の名前だけを読む。中身は、記録に残さないため。
const namedSchema = z.object({
  type: z.string(),
  item: z.object({ type: z.string() }).optional().catch(undefined),
});

/**
 * 出力の1行を読む。投げない。
 *
 * @param line 改行を除いた1行。
 * @returns 読んだイベント。知らない種類なら、種類の名前を持つ `unknown`。
 */
export function parseCodexLine(line: string): CodexEvent {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return { type: "unknown", name: "broken" };
  }
  const event = eventSchema.safeParse(json);
  if (event.success) return event.data;
  const named = namedSchema.safeParse(json);
  if (!named.success) return { type: "unknown", name: "broken" };
  return { type: "unknown", name: named.data.item?.type ?? named.data.type };
}

/**
 * 失敗の文から、起動の終わり方を決める。
 *
 * codex は、失敗の種類を文でしか知らせない。文は 0.180.0 で確かめた。変わると、ほかの失敗と同じ `error` になる。
 * 契約の利用の上限も `error` にする。上限に達したことは、文ではなく、セッションの記録の枠で見分ける(`usedUpUntil`)。
 *
 * @param message `turn.failed` の文。
 * @returns ファクトリーが渡した上限に達したときだけ `budget_exceeded`。
 */
export function codexFailure(message: string): "budget_exceeded" | "error" {
  return message === "budget reached" ? "budget_exceeded" : "error";
}
