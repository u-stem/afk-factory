import { afterEach, describe, expect, test } from "bun:test";

import type { Metrics } from "@/server/domain/metrics";

import { fetchMetrics } from "./client";

const METRICS: Metrics = {
  pullRequestCount: 0,
  mergedCount: 0,
  closedCount: 0,
  closeReasonCounts: {
    intent: 0,
    approach: 0,
    defect: 0,
    too_big: 0,
    other: 0,
    unset: 0,
  },
  mergedWithoutHumanCommits: { numerator: 0, denominator: 0 },
  humanCommitTotal: 0,
  uncountedMergeCount: 0,
  averageFixCount: null,
  stoppedRuns: { numerator: 0, denominator: 0 },
  retryCount: 0,
  medianMsToPullRequest: null,
  costUsdPerMerge: null,
  activeMsPerMerge: null,
};

let server: ReturnType<typeof Bun.serve> | undefined;

afterEach(async () => {
  await server?.stop(true);
  server = undefined;
});

// 空いているポートで、決まった答えを返すサーバーを立て、その URL と、受けたパスを返す。
function serve(status: number, body: unknown, raw = false) {
  const paths: string[] = [];
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      paths.push(`${url.pathname}${url.search}`);
      return raw
        ? new Response(String(body), { status })
        : Response.json(body, { status });
    },
  });
  return { url: server.url.href, paths };
}

// 失敗した約束の、Error の文言を返す。成功したときは空文字にする。
async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("fetchMetrics", () => {
  test("returns the numbers the server answers", async () => {
    const { url } = serve(200, METRICS);

    expect(
      await fetchMetrics({ url, since: undefined, until: undefined }),
    ).toEqual(METRICS);
  });

  test("asks for the period it was given", async () => {
    const { url, paths } = serve(200, METRICS);

    await fetchMetrics({ url, since: "2026-12-01", until: "2026-12-06" });

    expect(paths).toEqual(["/api/metrics?since=2026-12-01&until=2026-12-06"]);
  });

  test("explains a period the server refused", async () => {
    const { url } = serve(400, {
      errors: [{ field: "since", code: "invalid_type" }],
    });

    expect(
      await messageOf(
        fetchMetrics({ url, since: "2026/12/01", until: undefined }),
      ),
    ).toContain("Invalid --since or --until");
  });

  test("reports another answer of the server", async () => {
    const { url } = serve(500, { error: "Internal Server Error" });

    expect(
      await messageOf(
        fetchMetrics({ url, since: undefined, until: undefined }),
      ),
    ).toContain("afk-factory answered 500");
  });

  test.each([
    [
      "a body that is not JSON",
      "<html>not afk-factory</html>",
      true,
      "not JSON",
    ],
    [
      "a body of another shape",
      { pullRequestCount: "many" },
      false,
      "invalid: pullRequestCount",
    ],
  ])("reports %s on a 200 answer", async (_name, body, raw, detail) => {
    const { url } = serve(200, body, raw);

    expect(
      await messageOf(
        fetchMetrics({ url, since: undefined, until: undefined }),
      ),
    ).toContain(`afk-factory answered an unexpected body (${detail}`);
  });

  test("tells how to start the server when nothing answers", async () => {
    const { url } = serve(200, METRICS);
    await server?.stop(true);
    server = undefined;

    expect(
      await messageOf(
        fetchMetrics({ url, since: undefined, until: undefined }),
      ),
    ).toContain(`Could not reach afk-factory at ${url}`);
  });
});
