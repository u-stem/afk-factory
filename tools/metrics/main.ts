/**
 * 期間ごとの数字を表にして出す道具。`bun run metrics` で動かす。
 *
 * DB は開かず、動いているサーバーの `GET /api/metrics` を呼ぶ(`docs/development/architecture.md` の「DB」)。
 * 既定は `bun start` のサーバーで、`--url` で別のサーバーを指せる。
 * `--since` と `--until` は JST の日付(`YYYY-MM-DD`)で、`--until` の日の終わりまでを含める。
 */

import { DEFAULT_URL, fetchMetrics } from "./client";
import { formatMetrics } from "./format";
import { parseMetricsArgs } from "./options";

try {
  const options = parseMetricsArgs(Bun.argv.slice(2));
  const metrics = await fetchMetrics({
    url: options.url ?? DEFAULT_URL,
    since: options.since,
    until: options.until,
  });
  console.log(formatMetrics(metrics, options));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
