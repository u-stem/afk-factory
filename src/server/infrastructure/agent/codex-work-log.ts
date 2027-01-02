import { z } from "zod";

import type { WorkLogLine } from "@/server/domain/work-log";
import {
  type CodexItem,
  parseCodexLine,
} from "@/server/infrastructure/agent/codex-events";
import { textOfPart } from "@/server/infrastructure/agent/text-part";

// ファクトリーが、codex の行に足した項目(`codex-runner.ts`)。
const addedSchema = z.object({
  written_at: z.iso.datetime(),
  launch_id: z.string().min(1),
});

// codex は、コマンドをシェルで包んで知らせる。引用符を1組だけ外し、外せない形は、包みだけを除いて残す。
const SHELL_WRAP = /^\/bin\/zsh -l?c (.*)$/s;
const QUOTED = /^'([^']*)'$/s;
function commandOf(command: string): string {
  const inner = SHELL_WRAP.exec(command)?.[1] ?? command;
  return QUOTED.exec(inner)?.[1] ?? inner;
}

/** 行に足した項目と、件の鍵。 */
type Place = {
  readonly at: string;
  readonly entryId: string;
  readonly launchId: string;
};

// 呼び出しの ID は、起動ごとに 0 から始まるので、起動の印を付けて、ログの中で重ならないようにする。
const callId = ({ launchId }: Place, item: CodexItem) =>
  `${launchId}:${item.id}`;

// 道具の呼び出しを始めた項目。コマンドは、claude の道具の名前にそろえる。作業ログの見出しと、動かしたコマンドの確かめが、名前で見分けるため。
function startedLines(item: CodexItem, place: Place): readonly WorkLogLine[] {
  const call = {
    kind: "tool_use",
    entryId: place.entryId,
    at: place.at,
    id: callId(place, item),
    parentId: null,
  } as const;
  switch (item.type) {
    case "command_execution":
      return [
        { ...call, name: "Bash", input: { command: commandOf(item.command) } },
      ];
    case "mcp_tool_call":
      return [
        {
          ...call,
          name: `mcp__${item.server}__${item.tool}`,
          input: item.arguments,
        },
      ];
    default:
      return [];
  }
}

// ファイルの書き換え。claude の道具の名前にそろえ、ファイルごとに、呼び出しと結果の組にする。作業ログの見出しは、1つの呼び出しに1つのファイルを書くため。
function fileChangeLines(
  item: Extract<CodexItem, { type: "file_change" }>,
  place: Place,
): readonly WorkLogLine[] {
  return item.changes.flatMap(({ path, kind }, index) => {
    const id = `${callId(place, item)}:${index}`;
    return [
      {
        kind: "tool_use",
        entryId: place.entryId,
        at: place.at,
        id,
        parentId: null,
        name: kind === "add" ? "Write" : "Edit",
        input: { file_path: path },
      },
      {
        kind: "tool_result",
        id,
        content: "",
        error: item.status !== "completed",
      },
    ] as const;
  });
}

// Web の検索。言葉は、終わったときに届く。結果の中身は届かないので、空にする。
// 失敗した検索の項目も、成功と同じ形で届く(0.180.0 で確かめた)。`error: false` は、成功したという意味ではない。
function searchLines(
  item: Extract<CodexItem, { type: "web_search" }>,
  place: Place,
): readonly WorkLogLine[] {
  const id = callId(place, item);
  return [
    {
      kind: "tool_use",
      entryId: place.entryId,
      at: place.at,
      id,
      parentId: null,
      name: "WebSearch",
      input: { query: item.query },
    },
    { kind: "tool_result", id, content: "", error: false },
  ];
}

// 終わった項目。文と考えとファイルの書き換えと検索は、終わったときにだけ読む。
function completedLines(item: CodexItem, place: Place): readonly WorkLogLine[] {
  const { at, entryId } = place;
  switch (item.type) {
    case "agent_message":
      return [{ kind: "text", entryId, at, text: item.text, nested: false }];
    case "reasoning":
      return [
        { kind: "thinking", entryId, at, text: item.text, nested: false },
      ];
    case "command_execution":
      return [
        {
          kind: "tool_result",
          id: callId(place, item),
          content: item.aggregated_output,
          error: item.exit_code !== 0,
        },
      ];
    case "file_change":
      return fileChangeLines(item, place);
    case "web_search":
      return searchLines(item, place);
    case "mcp_tool_call":
      return [
        {
          kind: "tool_result",
          id: callId(place, item),
          content:
            item.error?.message ?? (item.result?.content ?? []).map(textOfPart),
          error: item.status !== "completed",
        },
      ];
    default:
      return [];
  }
}

/**
 * codex の1行から、作業ログの素材を読む。
 *
 * 読むのは、ファクトリーが時刻と起動の印を足して書いた行だけである(`codex-runner.ts`)。
 * ほかの行と項目は、読み飛ばす。投げない。
 *
 * @param json 行を JSON として読んだもの。
 * @param line 改行を除いた1行。
 * @param entryId 件の鍵。codex の行は、件を1つしか持たない。
 * @returns 1行から読めた素材。何も読めなければ空。
 */
export function codexWorkLogLines(
  json: unknown,
  line: string,
  entryId: string,
): readonly WorkLogLine[] {
  const added = addedSchema.safeParse(json);
  if (!added.success) return [];
  const at = added.data.written_at;
  const place = { at, entryId, launchId: added.data.launch_id };
  const event = parseCodexLine(line);
  switch (event.type) {
    case "thread.started":
      return [
        {
          kind: "launch",
          entryId,
          at,
          label: null,
          marked: false,
          launchKey: null,
        },
      ];
    case "item.started":
      return startedLines(event.item, place);
    case "item.completed":
      return completedLines(event.item, place);
    case "turn.completed":
      return [{ kind: "end", entryId, at, ok: true }];
    case "turn.failed":
      return [{ kind: "end", entryId, at, ok: false }];
    default:
      return [];
  }
}
