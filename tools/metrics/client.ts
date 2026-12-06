import { z } from "zod";

import type { Metrics } from "@/server/domain/metrics";
import { PRODUCTION_PORT } from "@/server/infrastructure/listen-port";

/**
 * 既定で呼ぶサーバー。`bun start` の URL である(`docs/guide/running.md` の「起動」)。
 *
 * `PORT` 環境変数は読まない。Bun が読み込む `.env` の、開発用の値を拾わないため。
 */
export const DEFAULT_URL = `http://127.0.0.1:${PRODUCTION_PORT}`;

// サーバーの答えは、この道具の外から来る入力なので、形を確かめる。
const ratioSchema = z.object({
  numerator: z.number(),
  denominator: z.number(),
});

const metricsSchema: z.ZodType<Metrics> = z.object({
  pullRequestCount: z.number(),
  mergedCount: z.number(),
  closedCount: z.number(),
  closeReasonCounts: z.object({
    intent: z.number(),
    approach: z.number(),
    defect: z.number(),
    too_big: z.number(),
    other: z.number(),
    unset: z.number(),
  }),
  mergedWithoutHumanCommits: ratioSchema,
  humanCommitTotal: z.number(),
  uncountedMergeCount: z.number(),
  averageFixCount: z.number().nullable(),
  stoppedRuns: ratioSchema,
  retryCount: z.number(),
  medianMsToPullRequest: z.number().nullable(),
  costUsdPerMerge: z.number().nullable(),
  activeMsPerMerge: z.number().nullable(),
});

/**
 * 動いているサーバーの `GET /api/metrics` を呼び、期間の数字を返す。
 *
 * @param options `url` はサーバーの URL。`since` と `until` は JST の日付(`YYYY-MM-DD`)で、省けば端を置かない。
 * @returns 期間の数字。
 * @throws サーバーに届かない、期間を断られた、ほかの状態で答えた、答えが JSON でないか形が違う、のどれかなら、理由を持つ `Error`。
 */
export async function fetchMetrics(options: {
  readonly url: string;
  readonly since: string | undefined;
  readonly until: string | undefined;
}): Promise<Metrics> {
  const endpoint = new URL("/api/metrics", options.url);
  if (options.since !== undefined) {
    endpoint.searchParams.set("since", options.since);
  }
  if (options.until !== undefined) {
    endpoint.searchParams.set("until", options.until);
  }
  let response: Response;
  try {
    response = await fetch(endpoint);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not reach afk-factory at ${options.url} (${reason}). Start it with \`bun start\`, or give a running server with --url.`,
    );
  }
  if (response.status === 400) {
    throw new Error(
      "Invalid --since or --until: use existing dates in the form YYYY-MM-DD, with --since not after --until.",
    );
  }
  if (response.status !== 200) {
    throw new Error(`afk-factory answered ${response.status}`);
  }
  // 200 でも、別のものが答えていたり、版が違ったりして、形が合わないことがある。
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("afk-factory answered an unexpected body (not JSON)");
  }
  const parsed = metricsSchema.safeParse(body);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join("."));
    throw new Error(
      `afk-factory answered an unexpected body (invalid: ${fields.join(", ")})`,
    );
  }
  return parsed.data;
}
