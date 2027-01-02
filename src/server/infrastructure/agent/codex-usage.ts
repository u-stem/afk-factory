import { z } from "zod";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import { codexCostUsd, type CodexModel } from "@/server/domain/codex-model";
import {
  CODEX_FIVE_HOUR_KEY,
  CODEX_WEEKLY_KEY,
} from "@/server/domain/usage-window";
import { codexTokensSchema } from "@/server/infrastructure/agent/codex-events";

const windowSchema = z.object({
  used_percent: z.number(),
  window_minutes: z.number(),
  // Unix 秒。
  resets_at: z.number(),
});

// 形が違う枠は、1つずつ捨てる。プランによって、2つ目がないことがある。
const limitsSchema = z.object({
  // ほかの名前は、別に数える枠である。長さが同じだと混ざるので、読まない。
  limit_id: z.literal("codex"),
  primary: windowSchema.nullable().catch(null),
  secondary: windowSchema.nullable().catch(null),
});

// モデルを1回呼ぶたびと、枠が変わるたびに書く行。枠と使ったトークン数の、どちらかだけのこともある。
const countSchema = z.object({
  // codex が知らせを受け取って、行を書いた時刻。
  timestamp: z.iso.datetime().transform((text) => new Date(text)),
  payload: z.object({
    type: z.literal("token_count"),
    info: z
      .object({
        last_token_usage: codexTokensSchema,
        // セッションの合計。
        total_token_usage: codexTokensSchema,
        model_context_window: z.number().nullable().catch(null),
      })
      .nullish()
      .catch(null),
    rate_limits: limitsSchema.nullish().catch(null),
  }),
});

type TokenCount = z.infer<typeof countSchema>;

const FIVE_HOUR_MINUTES = 5 * 60;
const WEEKLY_MINUTES = 7 * 24 * 60;

function keyOf(minutes: number): string {
  if (minutes === FIVE_HOUR_MINUTES) return CODEX_FIVE_HOUR_KEY;
  if (minutes === WEEKLY_MINUTES) return CODEX_WEEKLY_KEY;
  return `codex_${minutes}_minutes`;
}

// セッションの記録の1行から、`token_count` の知らせを読む。モデルを呼んだものとは限らない(`callsIn` が選ぶ)。ほかの行と、読めない行なら undefined。
function parseTokenCount(line: string): TokenCount | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  return countSchema.safeParse(json).data;
}

// 知らせから、利用の枠を読む。枠を1つも読めなければ undefined。範囲を外れた時刻の枠は、含めない。
// `status` は、いつも `allowed` である。使い切ったことは、枠の使用率で分かる(`createCodexUsageStatus`)。
function rateLimitOf(count: TokenCount): RateLimitInfo | undefined {
  const { primary, secondary } = count.payload.rate_limits ?? {};
  const windows = [primary, secondary].flatMap((window) => {
    if (window === null || window === undefined) return [];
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
    observedAt: count.timestamp,
    windows,
  };
}

/**
 * 起動が、利用の枠を使い切ったと知らされていれば、枠が戻る時刻を返す。
 *
 * @param rateLimit 起動が終わった後に読んだ枠(`readCodexUsage`)。
 * @param startedAt 起動を始めた時刻。前の起動が受け取った枠は、見ない。
 * @returns 使い切った枠がすべて戻る時刻。使い切っていなければ undefined。
 */
export function usedUpUntil(
  rateLimit: RateLimitInfo | undefined,
  startedAt: Date,
): Date | undefined {
  if (rateLimit === undefined || rateLimit.observedAt < startedAt) {
    return undefined;
  }
  return rateLimit.windows
    .filter(({ utilization }) => utilization >= 1)
    .map(({ resetsAt }) => resetsAt)
    .reduce<Date | undefined>(
      (latest, end) => (latest === undefined || end > latest ? end : latest),
      undefined,
    );
}

/** 読む起動。 */
type Launch = {
  readonly sessionId: string;
  /** 起動を始めた時刻。前の起動の呼び出しを、数えないために使う。 */
  readonly startedAt: Date;
  readonly model: CodexModel;
};

/** モデルを1回呼んだときの知らせ。 */
type Call = {
  readonly timestamp: Date;
  readonly info: NonNullable<TokenCount["payload"]["info"]>;
};

// 知らせのうち、モデルを呼んだものを選ぶ。
// 枠だけが変わった知らせ(上限で断られたときなど)は、前の呼び出しの量を、もう一度載せる。セッションの合計が前と同じなら、呼び出しではない(0.180.0 で確かめた)。
function callsIn(counts: readonly TokenCount[]): readonly Call[] {
  let before = "";
  return counts.flatMap(({ timestamp, payload: { info } }) => {
    if (info === null || info === undefined) return [];
    const total = JSON.stringify(info.total_token_usage);
    if (total === before) return [];
    before = total;
    return [{ timestamp, info }];
  });
}

// claude が送る記録と同じ形にする。
function recordOf(
  { timestamp, info }: Call,
  sequence: number,
  model: CodexModel,
): AgentApiCall {
  const usage = info.last_token_usage;
  const { cachedInputTokens, cacheWriteInputTokens } = usage;
  return {
    kind: "request",
    sequence,
    occurredAt: timestamp.getTime(),
    model,
    querySource: null,
    // codex は、実際に使った値を知らせない。渡した値は、起動の記録が持つ。
    effort: null,
    agentId: null,
    costUsdMicros: Math.round(codexCostUsd(model, usage) * 1_000_000),
    // claude と同じく、キャッシュの分を除いて数える。
    inputTokens: Math.max(
      0,
      usage.inputTokens - cachedInputTokens - cacheWriteInputTokens,
    ),
    outputTokens: usage.outputTokens,
    cacheReadTokens: cachedInputTokens,
    cacheCreationTokens: cacheWriteInputTokens,
    contextWindowSize: info.model_context_window,
    durationMs: null,
    statusCode: null,
    errorType: null,
  };
}

/**
 * codex がセッションの記録に書いた、最後の利用の枠と、この起動がモデルを呼んだ記録を読む。
 *
 * `codex exec --json` の出力には、どちらも載らない。記録には、起動が上限に達して失敗したときも、使い切った枠が残る(0.180.0 で確かめた)。
 *
 * @param loginDir ファクトリー専用の codex のログインのフォルダ(`CODEX_HOME`)。
 * @param launch 読む起動。
 * @returns `rateLimit` は枠。続けた起動が何も知らせなかったときは、前の起動が受け取った、古い枠である。記録がないか、枠の行がなければ undefined。
 *   `calls` は、この起動の分だけである。
 *   `totalCostUsd` は、前の起動の分も足した、セッションの合計(`AgentOutcome.totalCostUsd` と同じ)。モデルを呼んだ記録がなければ null。
 */
export async function readCodexUsage(
  loginDir: string,
  launch: Launch,
): Promise<{
  readonly rateLimit: RateLimitInfo | undefined;
  readonly calls: readonly AgentApiCall[];
  readonly totalCostUsd: number | null;
}> {
  const records = new Bun.Glob(
    `sessions/*/*/*/rollout-*-${launch.sessionId}.jsonl`,
  );
  const counts: TokenCount[] = [];
  // 続けたセッションは、始めた日の同じファイルに書き足す。
  for await (const path of records.scan({ cwd: loginDir, absolute: true })) {
    for (const line of (await Bun.file(path).text()).split("\n")) {
      const count = parseTokenCount(line);
      if (count !== undefined) counts.push(count);
    }
  }
  const calls = callsIn(counts);
  const last = calls.at(-1);
  return {
    totalCostUsd:
      last === undefined
        ? null
        : codexCostUsd(launch.model, last.info.total_token_usage),
    rateLimit: counts
      .map(rateLimitOf)
      .findLast((rateLimit) => rateLimit !== undefined),
    calls: calls
      .filter(({ timestamp }) => timestamp >= launch.startedAt)
      .map((call, sequence) => recordOf(call, sequence, launch.model)),
  };
}
