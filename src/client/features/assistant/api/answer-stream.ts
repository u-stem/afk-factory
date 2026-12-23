// 答えの流れ(1行に1つの JSON)を読む。

import { z } from "zod";

import type { AnswerEvent } from "@/client/features/assistant/lib/conversation";
import type { AssistantStreamEvent } from "@/server/presentation/responses/assistant";

const sourceSchema = z.union([
  z.object({
    type: z.literal("doc"),
    // ページの名前は、リンクの行き先になるので、名前の形だけを受ける。
    page: z.string().regex(/^[\w-]+$/),
    heading: z.string().nullable(),
  }),
  z.object({
    type: z.literal("work_item"),
    number: z.number().int(),
    id: z.string().regex(/^[\w-]+$/),
    title: z.string(),
  }),
]);

// サーバーの型と合わない形を書くと、型の検査が落ちる。
const eventSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("reset") }),
  z.object({
    type: z.literal("tool"),
    tool: z.enum(["search_docs", "read_doc"]),
  }),
  z.object({
    type: z.literal("tool"),
    tool: z.literal("read_work_item"),
    number: z.number().int().nullable(),
  }),
  z.object({ type: z.literal("done"), sources: z.array(sourceSchema) }),
  z.object({
    type: z.literal("failed"),
    reason: z.enum(["timed_out", "budget_exceeded", "usage_limited", "failed"]),
  }),
]) satisfies z.ZodType<AssistantStreamEvent>;

/**
 * 流れの1行を読む。
 *
 * @param line 改行を除いた1行。
 * @returns 出来事。JSON でない行と、知らない形の行は undefined。
 */
export function parseAnswerLine(line: string): AnswerEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = eventSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

// 行の並びを伝え、`done` か `failed` があったかを返す。
function emitLines(
  lines: readonly string[],
  onEvent: (event: AnswerEvent) => void,
): boolean {
  let finished = false;
  for (const line of lines) {
    const event = parseAnswerLine(line);
    if (event === undefined) continue;
    finished ||= event.type === "done" || event.type === "failed";
    onEvent(event);
  }
  return finished;
}

/**
 * 答えの流れを、終わりまで読む。
 *
 * 多くのバイトで書く文字が、届いた塊の境で割れても、次の塊とつないで読む。
 *
 * @param body 応答の本文。
 * @param onEvent 読めた出来事を、届いた順に渡す。
 * @returns `done` か `failed` が届いたら `finished`。届かずに終わったか、読む途中で切れたら `cut`。
 */
export async function readAnswerStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: AnswerEvent) => void,
): Promise<"finished" | "cut"> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      // 最後の要素は、まだ改行の届いていない行である。流れが終わったら、それも読む。
      rest = done ? "" : lines.splice(-1).join("");
      finished = emitLines(lines, onEvent) || finished;
      if (done) break;
    }
  } catch {
    // 読む途中で切れた。届いた所までは、伝えてある。
  }
  return finished ? "finished" : "cut";
}
