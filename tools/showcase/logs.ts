/**
 * 作業ログのタブに出す、実行の出力(`runs/<実行の ID>/agent.jsonl`)の見本。
 *
 * 偽の claude が書く行(`tools/fakes/work-log-fixtures.ts`)を、起動の印と終わりの印で挟んで並べる。
 * パイプラインを流さないので、時刻は、実行の始まりから順に振る。
 */

import {
  FAKE_CLAUDE_VERSION,
  FAKE_DEFAULT_MODEL,
} from "@tools/fakes/fake-claude";
import { type WorkFlavor, workLines } from "@tools/fakes/work-log-fixtures";

import type { LaunchLabel } from "@/server/domain/work-log";
import { launchMarkerLine } from "@/server/infrastructure/agent/launch-marker";

const SECOND_MS = 1000;

/** 1回の起動(`system/init` から `result` まで)の見本の値。 */
export type LaunchSpec = {
  /** 呼び出しの種類。実装、検証の直し、修正依頼。道具を使わず、`question` の文だけを書く起動(答えを書かせる起動など)は null。 */
  readonly flavor: WorkFlavor | null;
  /** 最後の文に書く問い。書かないなら null。 */
  readonly question: string | null;
  /** ファクトリーが書く起動の印。モデルと費用を見せる起動だけに付ける。`key` は、モデルの呼び出しの記録と結ぶ鍵。 */
  readonly marker?: { readonly label: LaunchLabel; readonly key: string };
  /** 最後の道具の呼び出しの結果を返さないか。`running` の実行の形。 */
  readonly pending?: boolean;
};

// 文を1つだけ書く、`assistant` の行。
function textLine(at: Date, text: string) {
  return {
    type: "assistant",
    timestamp: at.toISOString(),
    parent_tool_use_id: null,
    message: { role: "assistant", content: [{ type: "text", text }] },
  };
}

/**
 * 実行の出力の行を作る。起動ごとに、起動の印、作業の行、終わりの印を並べる。
 *
 * @param input `title` はタスクの題。`folder` は作業のフォルダの絶対パス。`startedAt` は最初の起動の時刻。`launches` は起動の並び。
 * @returns 書く順の行。
 */
export function runLogLines(input: {
  readonly title: string;
  readonly folder: string;
  readonly startedAt: Date;
  readonly launches: readonly LaunchSpec[];
}): readonly unknown[] {
  const lines: unknown[] = [];
  let at = input.startedAt;
  input.launches.forEach((launch, index) => {
    if (launch.marker !== undefined) {
      const { label, key } = launch.marker;
      lines.push(JSON.parse(launchMarkerLine(label, at, key)));
    }
    lines.push({
      type: "system",
      subtype: "init",
      session_id: `showcase-session-${index}`,
      claude_code_version: FAKE_CLAUDE_VERSION,
      model: FAKE_DEFAULT_MODEL,
      written_at: at.toISOString(),
    });
    const now = new Date(at.getTime() + SECOND_MS);
    const work =
      launch.flavor === null
        ? [textLine(now, launch.question ?? "")]
        : workLines({
            title: input.title,
            folder: input.folder,
            flavor: launch.flavor,
            pending: launch.pending ?? false,
            question: launch.question,
            now,
          });
    lines.push(...work);
    at = new Date(at.getTime() + SECOND_MS * (work.length + 2));
    if (launch.pending !== true) {
      lines.push({
        type: "result",
        subtype: "success",
        is_error: false,
        written_at: at.toISOString(),
      });
    }
    at = new Date(at.getTime() + 20 * SECOND_MS);
  });
  return lines;
}
