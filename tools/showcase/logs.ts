/**
 * 作業ログのタブに出す、実行の出力(`runs/<実行の ID>/agent.jsonl`)の見本。
 *
 * 偽の claude が書く行(`tools/ui-check/work-log-fixtures.ts`)を、起動の印と終わりの印で挟んで並べる。
 * パイプラインを流さないので、時刻は、実行の始まりから順に振る。
 */

import {
  FAKE_CLAUDE_VERSION,
  FAKE_DEFAULT_MODEL,
} from "@tools/ui-check/fake-claude";
import { type WorkFlavor, workLines } from "@tools/ui-check/work-log-fixtures";

const SECOND_MS = 1000;

/** 1回の起動(`system/init` から `result` まで)の見本の値。 */
export type LaunchSpec = {
  /** 呼び出しの種類。実装、検証の直し、修正依頼。 */
  readonly flavor: WorkFlavor;
  /** 最後の文に書く問い。書かないなら null。 */
  readonly question: string | null;
  /** 最後の道具の呼び出しの結果を返さないか。`running` の実行の形。 */
  readonly pending?: boolean;
};

/**
 * 実行の出力の行を作る。起動ごとに、起動の印、作業の行、終わりの印を並べる。
 *
 * @param input `title` は項目の題。`startedAt` は最初の起動の時刻。`launches` は起動の並び。
 * @returns 書く順の行。
 */
export function runLogLines(input: {
  readonly title: string;
  readonly startedAt: Date;
  readonly launches: readonly LaunchSpec[];
}): readonly unknown[] {
  const lines: unknown[] = [];
  let at = input.startedAt;
  input.launches.forEach((launch, index) => {
    lines.push({
      type: "system",
      subtype: "init",
      session_id: `showcase-session-${index}`,
      claude_code_version: FAKE_CLAUDE_VERSION,
      model: FAKE_DEFAULT_MODEL,
      written_at: at.toISOString(),
    });
    const work = workLines({
      title: input.title,
      flavor: launch.flavor,
      pending: launch.pending ?? false,
      question: launch.question,
      now: new Date(at.getTime() + SECOND_MS),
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
