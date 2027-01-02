import { z } from "zod";

import type { WorkLogLine } from "@/server/domain/work-log";
import { codexWorkLogLines } from "@/server/infrastructure/agent/codex-work-log";
import { parseLaunchMarker } from "@/server/infrastructure/agent/launch-marker";
import { isErrorResult } from "@/server/infrastructure/agent/stream-json";

// `claude -p --output-format stream-json` の1行ずつのイベントのうち、作業ログが読むものの形。
// 形は claude 2.1.340 で確かめた。知らない項目は読み飛ばし、版が上がって項目が増えても読めるようにする。
// 時刻は、`system` と `result` の行が `written_at` に、`assistant` と `user` の行が `timestamp` に持つ。
// `system/init` と `result` の形は、`stream-json.ts` も読む。あちらは、判断に使う項目が欠けた行を捨てる厳しい読み方で、
// こちらは、画面に出すだけなので、`type` と `subtype` だけで読む。厳しさが違うので、形は共有しない。
// 同じ行を両方に通して、食い違いを見つけるテストは `stream-line-shapes.small.test.ts` にある。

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
function parentIdOf(parent: unknown): string | null {
  return typeof parent === "string" && parent !== "" ? parent : null;
}

// 結果の項目は、文の項目なら文を、ほかの種類の項目なら null にする。
function resultPart(item: unknown): string | null {
  const text = textSchema.safeParse(item);
  return text.success ? text.data.text : null;
}

// 件の鍵。行のファイルの中の位置(バイト)と、行の中の項目の位置を、`:` でつなぐ。
function entryIdOf(offset: number, index: number): string {
  return `${offset}:${index}`;
}

// 会話の古い部分を、自動で要約に置き換えた印。形は claude 2.1.358 の出力で確かめた。
const SUMMARY_SUBTYPE = "compact_boundary";
const summarySchema = z.object({
  type: z.literal("system"),
  subtype: z.literal(SUMMARY_SUBTYPE),
  session_id: z.string(),
});

/**
 * stream-json の1行が、会話を要約に置き換えた印なら、そのセッションの ID を読む。
 *
 * 出力の全体を調べるときに使うので、印の語を含まない行は、JSON として読まない。
 *
 * @param line 改行を除いた1行。
 * @returns セッションの ID。印でない行と、壊れた行は undefined。
 */
export function summarisedSessionOf(line: string): string | undefined {
  if (!line.includes(SUMMARY_SUBTYPE)) return undefined;
  try {
    const parsed = summarySchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data.session_id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * エージェントの出力の1行から、作業ログの素材を読む。
 *
 * claude の stream-json の形でない行は、codex の行として読む(`codexWorkLogLines`)。種類の名前が重ならないので、どちらが書いたかは、行だけで決まる。
 * 読むのは、ファクトリーが書いた起動の印(`launchMarkerLine`)、`system/init`、`assistant` の文と考えと道具の呼び出し、`user` の道具の結果、`result` である。
 * 起動の印は、形が合うものだけを読む。信頼してよい訳は、`docs/factory/pipeline.md` の「実行ごとに残るもの」にある。
 * ほかの行と項目、壊れた行は、読み飛ばす。投げない。
 *
 * @param line 改行を除いた1行。
 * @param offset 行の先頭の、ファイルの中の位置(バイト)。件の鍵に使う。
 * @returns 1行から読めた素材。1つの `assistant` の行は、項目の数だけ返す。何も読めなければ空。
 */
export function parseWorkLogLine(
  line: string,
  offset: number,
): readonly WorkLogLine[] {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return [];
  }
  // ファクトリーが書いた起動の印。形が合うものだけを読み、起動の名前は、知っているものだけを持たせる。
  const marker = parseLaunchMarker(json);
  if (marker !== null) {
    return [
      {
        kind: "launch",
        entryId: entryIdOf(offset, 0),
        at: toIsoTime(marker.at),
        label: marker.label,
        marked: true,
        launchKey: marker.key,
      },
    ];
  }
  const parsed = lineSchema.safeParse(json);
  if (!parsed.success) {
    return codexWorkLogLines(json, line, entryIdOf(offset, 0));
  }
  const event = parsed.data;
  switch (event.type) {
    case "system":
      return [
        {
          kind: "launch",
          entryId: entryIdOf(offset, 0),
          at: toIsoTime(event.written_at),
          label: null,
          marked: false,
          launchKey: null,
        },
      ];
    case "result":
      return [
        {
          kind: "end",
          entryId: entryIdOf(offset, 0),
          at: toIsoTime(event.written_at),
          ok: !isErrorResult(event),
        },
      ];
    case "assistant": {
      const at = toIsoTime(event.timestamp);
      const parentId = parentIdOf(event.parent_tool_use_id);
      const nested = parentId !== null;
      return event.message.content.flatMap(
        (raw, index): readonly WorkLogLine[] => {
          const item = assistantItemSchema.safeParse(raw);
          if (!item.success) return [];
          const entryId = entryIdOf(offset, index);
          switch (item.data.type) {
            case "text":
              return [
                { kind: "text", entryId, at, text: item.data.text, nested },
              ];
            case "thinking":
              return [
                {
                  kind: "thinking",
                  entryId,
                  at,
                  text: item.data.thinking,
                  nested,
                },
              ];
            case "tool_use":
              return [
                {
                  kind: "tool_use",
                  entryId,
                  at,
                  id: item.data.id,
                  name: item.data.name,
                  input: item.data.input,
                  parentId,
                },
              ];
          }
        },
      );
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
