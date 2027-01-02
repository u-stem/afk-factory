import { z } from "zod";

import type { Clock } from "@/server/application/ports/clock";
import type { CodexUsage } from "@/server/application/ports/codex-usage";
import {
  CODEX_FIVE_HOUR_KEY,
  CODEX_WEEKLY_KEY,
  mergeUsageWindows,
  type UsageWindow,
} from "@/server/domain/usage-window";

const windowSchema = z.object({
  used_percent: z.number(),
  window_minutes: z.number(),
  // Unix 秒。
  resets_at: z.number(),
});

// 形が違う枠は、1つずつ捨てる。プランによって、2つ目がないことがある。
const usageSchema = z.object({
  payload: z.object({
    type: z.literal("token_count"),
    rate_limits: z.object({
      primary: windowSchema.nullable().catch(null),
      secondary: windowSchema.nullable().catch(null),
    }),
  }),
});

const FIVE_HOUR_MINUTES = 5 * 60;
const WEEKLY_MINUTES = 7 * 24 * 60;

function keyOf(minutes: number): string {
  if (minutes === FIVE_HOUR_MINUTES) return CODEX_FIVE_HOUR_KEY;
  if (minutes === WEEKLY_MINUTES) return CODEX_WEEKLY_KEY;
  return `codex_${minutes}_minutes`;
}

/**
 * セッションの記録の1行から、利用の枠を読む。
 *
 * @param line `rollout-*.jsonl` の1行。
 * @returns 枠。枠の行でなければ undefined。範囲を外れた時刻の枠は、含めない。
 */
export function parseCodexUsageLine(
  line: string,
): readonly UsageWindow[] | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = usageSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { primary, secondary } = parsed.data.payload.rate_limits;
  return [primary, secondary].flatMap((window) => {
    if (window === null) return [];
    const resetsAt = new Date(window.resets_at * 1000);
    if (Number.isNaN(resetsAt.getTime())) return [];
    return [
      {
        key: keyOf(window.window_minutes),
        utilization: window.used_percent / 100,
        resetsAt,
      },
    ];
  });
}

/**
 * codex がセッションの記録に書いた、最後の利用の枠を読む。
 *
 * `codex exec --json` の出力には、枠が載らない。記録には、起動が上限に達して失敗したときも、使い切った枠が残る(0.180.0 で確かめた)。
 *
 * @param loginDir ファクトリー専用の codex のログインのフォルダ(`CODEX_HOME`)。
 * @param sessionId 読むセッション。
 * @returns 枠。記録がないか、枠の行がなければ、空。
 */
export async function readCodexUsage(
  loginDir: string,
  sessionId: string,
): Promise<readonly UsageWindow[]> {
  const records = new Bun.Glob(`sessions/*/*/*/rollout-*-${sessionId}.jsonl`);
  // 続けたセッションは、始めた日の同じファイルに書き足す。
  for await (const path of records.scan({ cwd: loginDir, absolute: true })) {
    const lines = (await Bun.file(path).text()).split("\n");
    for (const line of lines.toReversed()) {
      const windows = parseCodexUsageLine(line);
      if (windows !== undefined) return windows;
    }
  }
  return [];
}

/**
 * codex の利用の枠を、メモリに覚えるものを作る。
 *
 * @param clock 記録した時刻と、解けた枠を忘れる判断に使う時刻。
 */
export function createCodexUsage(clock: Clock): CodexUsage {
  let last: ReturnType<CodexUsage["last"]> = null;
  return {
    last: () => last,
    record(windows) {
      if (windows.length === 0) return;
      const now = clock.now();
      last = {
        windows: mergeUsageWindows(last?.windows ?? [], windows, now),
        recordedAt: now,
      };
    },
  };
}
