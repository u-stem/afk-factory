import { z } from "zod";

import type { AssistantAgentEvent } from "@/server/application/ports/assistant-agent";
import { assistantToolOf } from "@/server/domain/assistant-tools";
import {
  parseToolActivity,
  type ToolUse,
} from "@/server/infrastructure/agent/stream-json";

// `--include-partial-messages` を渡したときに届く、書きかけの文字の行。ほかの差分(考え、道具の入力)は読まない。
const textDeltaSchema = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("content_block_delta"),
    delta: z.object({ type: z.literal("text_delta"), text: z.string() }),
  }),
});

const workItemInput = z.object({ number: z.int() });

function textOf(line: string): string | undefined {
  try {
    const parsed = textDeltaSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data.event.delta.text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 道具の呼び出しを、画面へ伝える形にする。
 *
 * 番号が読めない呼び出しは、道具の側が断る。それでも、前置きを捨てられるよう、道具を引いたことは伝える。
 *
 * @param use 呼び出しの名前と入力。
 * @returns 起きたこと。アシスタントの道具でなければ空。
 */
export function toolEvents(
  use: Pick<ToolUse, "name" | "input">,
): readonly AssistantAgentEvent[] {
  const tool = assistantToolOf(use.name);
  if (tool === undefined) return [];
  if (tool !== "read_work_item") return [{ type: "tool", tool }];
  const input = workItemInput.safeParse(use.input);
  return [
    { type: "tool", tool, number: input.success ? input.data.number : null },
  ];
}

/**
 * stream-json の1行から、答えの文字と、道具の呼び出しを読む。
 *
 * 文字は、書きかけの差分だけから読む。書き終えた文(`assistant` の行)は、同じ文字をもう一度持つので、道具の呼び出しだけを読む。
 *
 * @param line 改行を除いた1行。
 * @returns 起きたこと。関係のない行と、壊れた行は空。
 */
export function readAssistantLine(
  line: string,
): readonly AssistantAgentEvent[] {
  const text = textOf(line);
  return text === undefined
    ? parseToolActivity(line).uses.flatMap(toolEvents)
    : [{ type: "text", text }];
}
