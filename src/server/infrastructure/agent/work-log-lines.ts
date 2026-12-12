import { z } from "zod";

import type { WorkLogLine } from "@/server/domain/work-log";
import { isErrorResult } from "@/server/infrastructure/agent/stream-json";

// `claude -p --output-format stream-json` の1行ずつのイベントのうち、作業ログが読むものの形。
// 形は claude 2.1.340 で確かめた。知らない項目は読み飛ばし、版が上がって項目が増えても読めるようにする。
// 時刻は、`system` と `result` の行が `written_at` に、`assistant` と `user` の行が `timestamp` に持つ。

const initSchema = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  written_at: z.unknown().optional(),
});

const resultSchema = z.object({
  type: z.literal("result"),
  subtype: z.string().catch(""),
  is_error: z.boolean().catch(false),
  written_at: z.unknown().optional(),
});

const assistantSchema = z.object({
  type: z.literal("assistant"),
  timestamp: z.unknown().optional(),
  parent_tool_use_id: z.unknown().optional(),
  message: z.object({ content: z.array(z.unknown()) }),
});

// `message.content` が文字列の行は、道具の結果を持たないので、読み飛ばす。
const userSchema = z.object({
  type: z.literal("user"),
  message: z.object({ content: z.array(z.unknown()) }),
});

const lineSchema = z.discriminatedUnion("type", [
  initSchema,
  resultSchema,
  assistantSchema,
  userSchema,
]);

const textSchema = z.object({ type: z.literal("text"), text: z.string() });

const assistantItemSchema = z.discriminatedUnion("type", [
  textSchema,
  z.object({ type: z.literal("thinking"), thinking: z.string() }),
  z.object({
    type: z.literal("tool_use"),
    id: z.string().min(1),
    name: z.string(),
    input: z.unknown(),
  }),
]);

const toolResultSchema = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string().min(1),
  content: z.union([z.string(), z.array(z.unknown())]).catch(""),
  is_error: z.boolean().catch(false),
});

// `Date.parse` は、`1` のような短い文字列も日時として読む。時刻の形のものだけを読む。
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/;

// 読めない時刻は null にする。読めたものは、`toISOString` の形に揃える。
function toIsoTime(value: unknown): string | null {
  if (typeof value !== "string" || !ISO_TIME.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

// サブエージェントの中で出た行は、親の道具の呼び出しの ID を持つ。
function isNested(parent: unknown): boolean {
  return typeof parent === "string" && parent !== "";
}

// 結果の項目は、文の項目なら文を、ほかの種類の項目なら null にする。
function resultPart(item: unknown): string | null {
  const text = textSchema.safeParse(item);
  return text.success ? text.data.text : null;
}

/**
 * stream-json の1行から、作業ログの素材を読む。
 *
 * 読むのは、`system/init`、`assistant` の文と考えと道具の呼び出し、`user` の道具の結果、`result` である。
 * ほかの行と項目、壊れた行は、読み飛ばす。投げない。
 *
 * @param line 改行を除いた1行。
 * @returns 1行から読めた素材。1つの `assistant` の行は、項目の数だけ返す。何も読めなければ空。
 */
export function parseWorkLogLine(line: string): readonly WorkLogLine[] {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return [];
  }
  const parsed = lineSchema.safeParse(json);
  if (!parsed.success) return [];
  const event = parsed.data;
  switch (event.type) {
    case "system":
      return [{ kind: "launch", at: toIsoTime(event.written_at) }];
    case "result":
      return [
        {
          kind: "end",
          at: toIsoTime(event.written_at),
          ok: !isErrorResult(event),
        },
      ];
    case "assistant": {
      const at = toIsoTime(event.timestamp);
      const nested = isNested(event.parent_tool_use_id);
      return event.message.content.flatMap((raw): readonly WorkLogLine[] => {
        const item = assistantItemSchema.safeParse(raw);
        if (!item.success) return [];
        switch (item.data.type) {
          case "text":
            return [{ kind: "text", at, text: item.data.text, nested }];
          case "thinking":
            return [{ kind: "thinking", at, text: item.data.thinking, nested }];
          case "tool_use":
            return [
              {
                kind: "tool_use",
                at,
                id: item.data.id,
                name: item.data.name,
                input: item.data.input,
                nested,
              },
            ];
        }
      });
    }
    case "user":
      return event.message.content.flatMap((raw): readonly WorkLogLine[] => {
        const item = toolResultSchema.safeParse(raw);
        if (!item.success) return [];
        const { content } = item.data;
        return [
          {
            kind: "tool_result",
            id: item.data.tool_use_id,
            content:
              typeof content === "string" ? content : content.map(resultPart),
            error: item.data.is_error,
          },
        ];
      });
  }
}
