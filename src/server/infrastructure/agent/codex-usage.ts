import { z } from "zod";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import {
  CODEX_FIVE_HOUR_KEY,
  CODEX_WEEKLY_KEY,
} from "@/server/domain/usage-window";

const windowSchema = z.object({
  used_percent: z.number(),
  window_minutes: z.number(),
  // Unix 秒。
  resets_at: z.number(),
});

// 形が違う枠は、1つずつ捨てる。プランによって、2つ目がないことがある。
const usageSchema = z.object({
  // codex が知らせを受け取って、行を書いた時刻。
  timestamp: z.iso.datetime().transform((text) => new Date(text)),
  payload: z.object({
    type: z.literal("token_count"),
    rate_limits: z.object({
      // ほかの名前は、別に数える枠である。長さが同じだと混ざるので、読まない。
      limit_id: z.literal("codex"),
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
 * @returns 枠と、知らせを受け取った時刻。枠を1つも読めない行なら undefined。範囲を外れた時刻の枠は、含めない。
 *   `status` は、いつも `allowed` である。使い切ったことは、枠の使用率で分かる(`createCodexUsageStatus`)。
 */
export function parseCodexUsageLine(line: string): RateLimitInfo | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = usageSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { primary, secondary } = parsed.data.payload.rate_limits;
  const windows = [primary, secondary].flatMap((window) => {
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
  if (windows.length === 0) return undefined;
  return {
    status: "allowed",
    resetsAt: null,
    limitType: null,
    observedAt: parsed.data.timestamp,
    windows,
  };
}

/**
 * codex がセッションの記録に書いた、最後の利用の枠を読む。
 *
 * `codex exec --json` の出力には、枠が載らない。記録には、起動が上限に達して失敗したときも、使い切った枠が残る(0.180.0 で確かめた)。
 *
 * @param loginDir ファクトリー専用の codex のログインのフォルダ(`CODEX_HOME`)。
 * @param sessionId 読むセッション。
 * @returns 枠。続けた起動が何も知らせなかったときは、前の起動が受け取った、古い枠である。記録がないか、枠の行がなければ undefined。
 */
export async function readCodexUsage(
  loginDir: string,
  sessionId: string,
): Promise<RateLimitInfo | undefined> {
  const records = new Bun.Glob(`sessions/*/*/*/rollout-*-${sessionId}.jsonl`);
  // 続けたセッションは、始めた日の同じファイルに書き足す。
  for await (const path of records.scan({ cwd: loginDir, absolute: true })) {
    const lines = (await Bun.file(path).text()).split("\n");
    for (const line of lines.toReversed()) {
      const usage = parseCodexUsageLine(line);
      if (usage !== undefined) return usage;
    }
  }
  return undefined;
}
