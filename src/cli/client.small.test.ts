import { describe, expect, test } from "bun:test";

import {
  type AfkApi,
  createClient,
  DEFAULT_URL,
  parseBaseUrl,
  type Transport,
  type UpdateResult,
} from "@/cli/client";
import { CliError } from "@/cli/errors";
import {
  auditProposals,
  detail,
  factory,
  fakeServer,
  json,
  leftoverIssue,
  metrics,
  metricsSeries,
  noContent,
  product,
  repeatedFailures,
  type Route,
  run,
  settingChanges,
  summary,
} from "@/cli/fakes.test-support";

const ID = "0192ce07-0000-7000-8000-000000000001";
const OTHER = "0192ce07-0000-7000-8000-000000000002";

function clientFor(routes: Readonly<Record<string, Route>>) {
  const server = fakeServer(routes);
  return {
    api: createClient(DEFAULT_URL, server.transport),
    calls: server.calls,
  };
}

// 失敗した約束の CliError を返す。
async function errorOf(promise: Promise<unknown>): Promise<CliError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CliError) return error;
  }
  throw new Error("expected a CliError");
}

describe("parseBaseUrl", () => {
  test("reduces the URL to its origin", () => {
    expect(parseBaseUrl("http://127.0.0.1:23500/")).toBe(
      "http://127.0.0.1:23500",
    );
  });

  test.each([
    ["the loopback address", "http://127.0.0.1:9999", "http://127.0.0.1:9999"],
    ["localhost", "http://localhost:9999/x?y=1", "http://127.0.0.1:9999"],
    ["localhost in capitals", "http://LOCALHOST:9999", "http://127.0.0.1:9999"],
    ["localhost without a port", "http://localhost", "http://127.0.0.1"],
  ])("accepts %s", (_case, text, origin) => {
    expect(parseBaseUrl(text)).toBe(origin);
  });

  test.each([
    ["not a URL", "localhost"],
    ["not http", "ftp://127.0.0.1"],
    ["a secure scheme", "https://127.0.0.1:23500"],
    ["another host", "http://example.com:23500"],
    [
      "a host that starts like the loopback address",
      "http://127.0.0.1.example.com",
    ],
    ["a private address", "http://192.168.0.5:23500"],
    ["every address", "http://0.0.0.0:23500"],
    ["the IPv6 loopback address", "http://[::1]:23500"],
    ["a user in front of another host", "http://127.0.0.1@example.com"],
  ])("rejects a URL that is %s as a usage error", (_case, text) => {
    expect(() => parseBaseUrl(text)).toThrow(CliError);
  });

  test("exits with 2 and says why a host outside the Mac is refused", () => {
    try {
      parseBaseUrl("http://example.com");
    } catch (error) {
      expect([
        error instanceof CliError ? error.exitCode : undefined,
        error instanceof CliError ? error.message : undefined,
      ]).toEqual([
        2,
        "接続先はこの Mac の中（127.0.0.1 か localhost）にしてください: http://example.com",
      ]);
    }
  });

  test("shortens and cleans the value in the message", () => {
    try {
      parseBaseUrl(`http://example.com/\u001b[2J${"a".repeat(100)}`);
    } catch (error) {
      expect(error instanceof CliError ? error.message : "").toBe(
        `接続先はこの Mac の中（127.0.0.1 か localhost）にしてください: http://example.com/[2J${"a".repeat(37)}…`,
      );
    }
  });
});

describe("the reading operations", () => {
  test("list the unfinished items", async () => {
    const list = { items: [summary()], doneCount: 2, doneCountByProduct: {} };
    const { api } = clientFor({ "GET /api/work-items": json(list) });

    expect(await api.listWorkItems()).toEqual(list);
  });

  test("list the finished items with the limit and the product", async () => {
    const page = { items: [summary()], hasMore: false };
    const { api, calls } = clientFor({
      [`GET /api/work-items/done?limit=10&productId=${ID}`]: json(page),
    });

    await api.listFinishedWorkItems({ limit: 10, productId: ID });

    expect(calls.map((call) => call.path)).toEqual([
      `/api/work-items/done?limit=10&productId=${ID}`,
    ]);
  });

  test("list the finished items without a product", async () => {
    const page = { items: [], hasMore: false };
    const { api } = clientFor({
      "GET /api/work-items/done?limit=50": json(page),
    });

    expect(
      await api.listFinishedWorkItems({ limit: 50, productId: undefined }),
    ).toEqual(page);
  });

  test("get an item", async () => {
    const item = detail();
    const { api } = clientFor({ [`GET /api/work-items/${ID}`]: json(item) });

    expect(await api.getWorkItem(ID)).toEqual(item);
  });

  test("get no item when it is not found", async () => {
    const { api } = clientFor({
      [`GET /api/work-items/${ID}`]: json({ error: "Not Found" }, 404),
    });

    expect(await api.getWorkItem(ID)).toBeUndefined();
  });

  test("list the runs of an item", async () => {
    const runs = [run()];
    const { api } = clientFor({
      [`GET /api/work-items/${ID}/runs`]: json({ items: runs }),
    });

    expect(await api.listRuns(ID)).toEqual(runs);
  });

  test("list no runs when the item is not found", async () => {
    const { api } = clientFor({
      [`GET /api/work-items/${ID}/runs`]: json({ error: "Not Found" }, 404),
    });

    expect(await api.listRuns(ID)).toBeUndefined();
  });

  test("list the products", async () => {
    const products = [product()];
    const { api } = clientFor({
      "GET /api/products": json({ items: products }),
    });

    expect(await api.listProducts()).toEqual(products);
  });

  test("get the factory", async () => {
    const state = factory();
    const { api } = clientFor({ "GET /api/factory": json(state) });

    expect(await api.getFactory()).toEqual(state);
  });
});

describe("getMetrics", () => {
  test("returns the numbers of the whole time when no date is given", async () => {
    const numbers = metrics();
    const { api } = clientFor({ "GET /api/metrics": json(numbers) });

    expect(
      await api.getMetrics({ since: undefined, until: undefined }),
    ).toEqual(numbers);
  });

  test("sends the dates it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/metrics?since=2026-12-01&until=2026-12-06": json(metrics()),
    });

    await api.getMetrics({ since: "2026-12-01", until: "2026-12-06" });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/metrics?since=2026-12-01&until=2026-12-06",
    ]);
  });

  test("sends only the date it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/metrics?until=2026-12-06": json(metrics()),
    });

    await api.getMetrics({ since: undefined, until: "2026-12-06" });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/metrics?until=2026-12-06",
    ]);
  });
});

describe("getMetricsSeries", () => {
  const SERIES = metricsSeries("week");

  test("returns the series", async () => {
    const { api } = clientFor({
      "GET /api/metrics/series?since=2026-12-01&by=week": json(SERIES),
    });

    expect(
      await api.getMetricsSeries({
        since: "2026-12-01",
        until: undefined,
        by: "week",
      }),
    ).toEqual({ kind: "ok", series: SERIES });
  });

  test("sends the end only when it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/metrics/series?since=2026-12-01&by=day&until=2026-12-06":
        json(SERIES),
    });

    await api.getMetricsSeries({
      since: "2026-12-01",
      until: "2026-12-06",
      by: "day",
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/metrics/series?since=2026-12-01&by=day&until=2026-12-06",
    ]);
  });

  test("returns the errors of a refused query", async () => {
    const errors = [{ field: "since", code: "invalid_type" }] as const;
    const { api } = clientFor({
      "GET /api/metrics/series?since=2026-01-01&by=day": json({ errors }, 400),
    });

    expect(
      await api.getMetricsSeries({
        since: "2026-01-01",
        until: undefined,
        by: "day",
      }),
    ).toEqual({ kind: "invalid", errors });
  });
});

describe("getRepeatedFailures", () => {
  test("returns the failures that repeat when no date is given", async () => {
    const report = repeatedFailures();
    const { api } = clientFor({ "GET /api/repeated-failures": json(report) });

    expect(
      await api.getRepeatedFailures({
        since: undefined,
        until: undefined,
        claudeCodeVersion: undefined,
      }),
    ).toEqual({ kind: "ok", report });
  });

  test("sends the dates it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/repeated-failures?since=2026-12-01&until=2026-12-06":
        json(repeatedFailures()),
    });

    await api.getRepeatedFailures({
      since: "2026-12-01",
      until: "2026-12-06",
      claudeCodeVersion: undefined,
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/repeated-failures?since=2026-12-01&until=2026-12-06",
    ]);
  });

  test("sends only the date it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/repeated-failures?until=2026-12-06": json(repeatedFailures()),
    });

    await api.getRepeatedFailures({
      since: undefined,
      until: "2026-12-06",
      claudeCodeVersion: undefined,
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/repeated-failures?until=2026-12-06",
    ]);
  });

  test("sends the Claude Code version it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/repeated-failures?claudeCodeVersion=2.1.348":
        json(repeatedFailures()),
    });

    await api.getRepeatedFailures({
      since: undefined,
      until: undefined,
      claudeCodeVersion: "2.1.348",
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/repeated-failures?claudeCodeVersion=2.1.348",
    ]);
  });

  test("sends a plus sign of the version percent-encoded", async () => {
    const { api, calls } = clientFor({
      "GET /api/repeated-failures?claudeCodeVersion=1.0.0%2Bbuild":
        json(repeatedFailures()),
    });

    await api.getRepeatedFailures({
      since: undefined,
      until: undefined,
      claudeCodeVersion: "1.0.0+build",
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/repeated-failures?claudeCodeVersion=1.0.0%2Bbuild",
    ]);
  });

  test("returns the errors of a refused query", async () => {
    const errors = [
      { field: "claudeCodeVersion", code: "invalid_type" },
    ] as const;
    const { api } = clientFor({
      "GET /api/repeated-failures?claudeCodeVersion=a+b": json({ errors }, 400),
    });

    expect(
      await api.getRepeatedFailures({
        since: undefined,
        until: undefined,
        claudeCodeVersion: "a b",
      }),
    ).toEqual({ kind: "invalid", errors });
  });
});

describe("listLeftoverIssues", () => {
  test("returns the items whose source Issue is left", async () => {
    const { api } = clientFor({
      "GET /api/work-items/leftover-issues": json({ items: [leftoverIssue()] }),
    });

    expect(await api.listLeftoverIssues()).toEqual([leftoverIssue()]);
  });
});

describe("getAuditProposals", () => {
  test("returns the proposals when no date is given", async () => {
    const report = auditProposals();
    const { api } = clientFor({ "GET /api/audit-proposals": json(report) });

    expect(
      await api.getAuditProposals({ since: undefined, until: undefined }),
    ).toEqual(report);
  });

  test("sends the dates it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/audit-proposals?since=2026-12-01&until=2026-12-06":
        json(auditProposals()),
    });

    await api.getAuditProposals({ since: "2026-12-01", until: "2026-12-06" });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/audit-proposals?since=2026-12-01&until=2026-12-06",
    ]);
  });

  test("sends only the date it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/audit-proposals?until=2026-12-06": json(auditProposals()),
    });

    await api.getAuditProposals({ since: undefined, until: "2026-12-06" });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/audit-proposals?until=2026-12-06",
    ]);
  });
});

describe("setAuditProposalTreatment", () => {
  const ROUTE = "PATCH /api/audit-proposals/3";

  test("returns ok on 204", async () => {
    const { api } = clientFor({ [ROUTE]: noContent() });

    expect(await api.setAuditProposalTreatment(3, "accepted")).toEqual({
      kind: "ok",
      workItem: undefined,
    });
  });

  test("returns the made work item on 200", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ workItem: { id: "item-94", number: 94 } }),
    });

    expect(await api.setAuditProposalTreatment(3, "accepted")).toEqual({
      kind: "ok",
      workItem: { id: "item-94", number: 94 },
    });
  });

  test("returns the field errors on 400", async () => {
    const errors = [{ field: "title", code: "required" } as const];
    const { api } = clientFor({ [ROUTE]: json({ errors }, 400) });

    expect(await api.setAuditProposalTreatment(3, "accepted")).toEqual({
      kind: "invalid",
      errors,
    });
  });

  test("sends the treatment with the source cli", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    await api.setAuditProposalTreatment(3, "dismissed");

    expect(calls.at(-1)?.body).toEqual({
      treatment: "dismissed",
      source: "cli",
    });
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.setAuditProposalTreatment(3, "open")).toEqual({
      kind: "not_found",
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect(
      (await errorOf(api.setAuditProposalTreatment(3, "open"))).message,
    ).toContain("HTTP 500");
  });
});

describe("listSettingChanges", () => {
  test("returns the history that the server answers", async () => {
    const history = settingChanges();
    const { api } = clientFor({
      "GET /api/setting-changes?limit=50": json(history),
    });

    expect(
      await api.listSettingChanges({
        since: undefined,
        until: undefined,
        limit: 50,
      }),
    ).toEqual(history);
  });

  test("sends the dates and the limit it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/setting-changes?limit=5&since=2026-12-01&until=2026-12-06":
        json(settingChanges()),
    });

    await api.listSettingChanges({
      since: "2026-12-01",
      until: "2026-12-06",
      limit: 5,
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/setting-changes?limit=5&since=2026-12-01&until=2026-12-06",
    ]);
  });

  test("sends only the date it is given", async () => {
    const { api, calls } = clientFor({
      "GET /api/setting-changes?limit=50&until=2026-12-06":
        json(settingChanges()),
    });

    await api.listSettingChanges({
      since: undefined,
      until: "2026-12-06",
      limit: 50,
    });

    expect(calls.map((call) => call.path)).toEqual([
      "/api/setting-changes?limit=50&until=2026-12-06",
    ]);
  });
});

const INPUT = {
  title: "t",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
};

describe("addWorkItem", () => {
  test("names the CLI as the entry and sends the hold flag", async () => {
    const { api, calls } = clientFor({
      "POST /api/work-items": json({ id: ID }, 201),
    });

    await api.addWorkItem(INPUT, true);

    expect(calls[0]?.body).toEqual({ ...INPUT, source: "cli", hold: true });
  });

  test("returns the id of the new item", async () => {
    const { api } = clientFor({
      "POST /api/work-items": json({ id: ID }, 201),
    });

    expect(await api.addWorkItem(INPUT, false)).toEqual({ kind: "ok", id: ID });
  });

  test("returns the errors of the rules", async () => {
    const errors = [{ field: "title", code: "required" }] as const;
    const { api } = clientFor({
      "POST /api/work-items": json({ errors }, 400),
    });

    expect(await api.addWorkItem(INPUT, false)).toEqual({
      kind: "invalid",
      errors,
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ "POST /api/work-items": json({}, 502) });

    expect((await errorOf(api.addWorkItem(INPUT, false))).message).toContain(
      "HTTP 502",
    );
  });
});

describe("checkWorkItemReadiness", () => {
  const READINESS = {
    items: [{ kind: "description", text: "完了の条件を書いてください" }],
    agent: "judged",
    ready: false,
  } as const;

  test("sends the fields of the item and nothing about the entry", async () => {
    const { api, calls } = clientFor({
      "POST /api/work-items/readiness": json(READINESS),
    });

    await api.checkWorkItemReadiness(INPUT);

    expect(calls[0]?.body).toEqual(INPUT);
  });

  test("returns the answer", async () => {
    const { api } = clientFor({
      "POST /api/work-items/readiness": json(READINESS),
    });

    expect(await api.checkWorkItemReadiness(INPUT)).toEqual({
      kind: "ok",
      readiness: READINESS,
    });
  });

  test("returns the errors of the rules", async () => {
    const errors = [{ field: "title", code: "required" }] as const;
    const { api } = clientFor({
      "POST /api/work-items/readiness": json({ errors }, 400),
    });

    expect(await api.checkWorkItemReadiness(INPUT)).toEqual({
      kind: "invalid",
      errors,
    });
  });

  test("returns busy when another check runs", async () => {
    const { api } = clientFor({
      "POST /api/work-items/readiness": json(
        { error: "Conflict", reason: "readiness_in_progress" },
        409,
      ),
    });

    expect(await api.checkWorkItemReadiness(INPUT)).toEqual({ kind: "busy" });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({
      "POST /api/work-items/readiness": json({}, 502),
    });

    expect(
      (await errorOf(api.checkWorkItemReadiness(INPUT))).message,
    ).toContain("HTTP 502");
  });

  test("waits as long as a slow request and says nothing was changed on a timeout", async () => {
    const api = createClient(
      DEFAULT_URL,
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      { read: 15_000, write: 30_000, slow: 120_000 },
    );

    const error = await errorOf(api.checkWorkItemReadiness(INPUT));

    expect([error.message, error.hint]).toEqual([
      "AFK Factory から、2分待っても答えがありませんでした（http://127.0.0.1:23500）。",
      "サーバーが重いか、止まっているかもしれません。少し待ってもう一度試してください。",
    ]);
  });
});

describe("updateWorkItem", () => {
  test.each<[string, Response, UpdateResult]>([
    ["done", noContent(), { kind: "ok" }],
    ["not found", json({ error: "Not Found" }, 404), { kind: "not_found" }],
    [
      "invalid",
      json({ errors: [{ field: "title", code: "required" }] }, 400),
      { kind: "invalid", errors: [{ field: "title", code: "required" }] },
    ],
  ])("returns the result (%s)", async (_case, response, expected) => {
    const { api } = clientFor({ [`PATCH /api/work-items/${ID}`]: response });

    expect(await api.updateWorkItem(ID, { title: "t" })).toEqual(expected);
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({
      [`PATCH /api/work-items/${ID}`]: json({}, 500),
    });

    expect(
      (await errorOf(api.updateWorkItem(ID, { title: "t" }))).exitCode,
    ).toBe(1);
  });
});

describe("the operations on one item", () => {
  const OPERATIONS: readonly (readonly [
    string,
    string,
    (api: AfkApi) => Promise<unknown>,
  ])[] = [
    [
      "move",
      `POST /api/work-items/${ID}/move`,
      (api) => api.moveWorkItem(ID, OTHER),
    ],
    ["delete", `DELETE /api/work-items/${ID}`, (api) => api.deleteWorkItem(ID)],
    [
      "restore",
      `POST /api/work-items/${ID}/restore`,
      (api) => api.restoreWorkItem(ID),
    ],
    [
      "retry",
      `POST /api/work-items/${ID}/retry`,
      (api) => api.act("retry", ID),
    ],
    ["hold", `POST /api/work-items/${ID}/hold`, (api) => api.act("hold", ID)],
    [
      "release",
      `POST /api/work-items/${ID}/release`,
      (api) => api.act("release", ID),
    ],
    [
      "pause",
      `POST /api/work-items/${ID}/pause`,
      (api) => api.act("pause", ID),
    ],
    [
      "resume",
      `POST /api/work-items/${ID}/resume`,
      (api) => api.act("resume", ID),
    ],
    [
      "cancel",
      `POST /api/work-items/${ID}/cancel`,
      (api) => api.act("cancel", ID),
    ],
    [
      "uncancel",
      `POST /api/work-items/${ID}/uncancel`,
      (api) => api.act("uncancel", ID),
    ],
  ];

  test.each(OPERATIONS)("%s returns ok on 204", async (_name, route, call) => {
    const { api } = clientFor({ [route]: noContent() });

    expect(await call(api)).toEqual({ kind: "ok" });
  });

  test.each(OPERATIONS)(
    "%s returns not_found on 404",
    async (_name, route, call) => {
      const { api } = clientFor({ [route]: json({ error: "Not Found" }, 404) });

      expect(await call(api)).toEqual({ kind: "not_found" });
    },
  );

  // 削除と、その取り消しのルートは、409 を返さない。
  test.each(
    OPERATIONS.filter(([name]) => name !== "delete" && name !== "restore"),
  )("%s returns conflict on 409", async (_name, route, call) => {
    const { api } = clientFor({
      [route]: json({ error: "Conflict", reason: "not_holdable" }, 409),
    });

    expect(await call(api)).toEqual({ kind: "conflict" });
  });

  test("retry returns the reason when an item split into children is refused", async () => {
    const { api } = clientFor({
      [`POST /api/work-items/${ID}/retry`]: json(
        { error: "Conflict", reason: "split_not_retryable" },
        409,
      ),
    });

    expect(await api.act("retry", ID)).toEqual({
      kind: "conflict",
      reason: "split_not_retryable",
    });
  });

  test("retry returns conflict on a 409 whose body cannot be read", async () => {
    const { api } = clientFor({
      [`POST /api/work-items/${ID}/retry`]: () =>
        new Response("not json", { status: 409 }),
    });

    expect(await api.act("retry", ID)).toEqual({ kind: "conflict" });
  });

  test.each(
    OPERATIONS.filter(([name]) => name === "delete" || name === "restore"),
  )(
    "%s treats a 409, which its route never returns, as unexpected",
    async (_name, route, call) => {
      const { api } = clientFor({ [route]: json({ error: "Conflict" }, 409) });

      expect((await errorOf(call(api))).message).toContain("HTTP 409");
    },
  );

  test("move sends the item to put it after, or null for the top", async () => {
    const { api, calls } = clientFor({
      [`POST /api/work-items/${ID}/move`]: noContent(),
    });

    await api.moveWorkItem(ID, null);

    expect(calls[0]?.body).toEqual({ afterId: null });
  });

  test("an operation fails on an unexpected status", async () => {
    const { api } = clientFor({
      [`POST /api/work-items/${ID}/hold`]: json({}, 500),
    });

    expect((await errorOf(api.act("hold", ID))).message).toContain("HTTP 500");
  });
});

describe("requestChanges", () => {
  const ROUTE = `POST /api/work-items/${ID}/change-request`;

  test("sends the content and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.requestChanges(ID, "Rename it.");

    expect([result, calls[0]?.body]).toEqual([
      { kind: "ok" },
      { content: "Rename it." },
    ]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.requestChanges(ID, "a")).toEqual({ kind: "not_found" });
  });

  test("returns the errors of the rules on 400", async () => {
    const errors = [{ field: "content", code: "required" }] as const;
    const { api } = clientFor({ [ROUTE]: json({ errors }, 400) });

    expect(await api.requestChanges(ID, " ")).toEqual({
      kind: "invalid",
      errors,
    });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json(
        { error: "Conflict", reason: "setup_not_change_requestable" },
        409,
      ),
    });

    expect(await api.requestChanges(ID, "a")).toEqual({
      kind: "conflict",
      reason: "setup_not_change_requestable",
    });
  });

  test("returns no reason for a reason that no request change has", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_resumable" }, 409),
    });

    expect(await api.requestChanges(ID, "a")).toEqual({
      kind: "conflict",
      reason: undefined,
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.requestChanges(ID, "a"))).message).toContain(
      "HTTP 500",
    );
  });
});

describe("resolveConflict", () => {
  const ROUTE = `POST /api/work-items/${ID}/conflict-resolution`;

  test("sends an empty body and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.resolveConflict(ID);

    expect([result, calls[0]?.body]).toEqual([{ kind: "ok" }, {}]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.resolveConflict(ID)).toEqual({ kind: "not_found" });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_conflicting" }, 409),
    });

    expect(await api.resolveConflict(ID)).toEqual({
      kind: "conflict",
      reason: "not_conflicting",
    });
  });

  test("returns no reason for one it does not know", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_withdrawable" }, 409),
    });

    expect(await api.resolveConflict(ID)).toEqual({
      kind: "conflict",
      reason: undefined,
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.resolveConflict(ID))).message).toContain(
      "HTTP 500",
    );
  });
});

describe("closeAndRetry", () => {
  const ROUTE = `POST /api/work-items/${ID}/close-and-retry`;

  test("sends the reason of the close and the confirmed pull request, and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.closeAndRetry(ID, "defect", 7);

    expect([result, calls[0]?.body]).toEqual([
      { kind: "ok" },
      { reason: "defect", prNumber: 7 },
    ]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.closeAndRetry(ID, "defect", 7)).toEqual({
      kind: "not_found",
    });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_closable" }, 409),
    });

    expect(await api.closeAndRetry(ID, "defect", 7)).toEqual({
      kind: "conflict",
      reason: "refused",
    });
  });

  test.each([
    ["not_retryable", "closed_not_retryable"],
    ["closed_not_finished", "closed_not_finished"],
    ["pr_changed", "pr_changed"],
    ["factory_held", "factory_held"],
  ] as const)(
    "tells how the conflict stopped on 409 (%s)",
    async (reason, expected) => {
      const { api } = clientFor({
        [ROUTE]: json({ error: "Conflict", reason }, 409),
      });

      expect(await api.closeAndRetry(ID, "defect", 7)).toEqual({
        kind: "conflict",
        reason: expected,
      });
    },
  );

  test("returns a failure of the close on 503", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ code: "close_failed" }, 503),
    });

    expect(await api.closeAndRetry(ID, "defect", 7)).toEqual({
      kind: "close_failed",
    });
  });

  test("returns an unconfirmed close on 503 with that code", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ code: "close_unconfirmed" }, 503),
    });

    expect(await api.closeAndRetry(ID, "defect", 7)).toEqual({
      kind: "close_unconfirmed",
    });
  });

  test("fails on a 503 with a code that is not known", async () => {
    const { api } = clientFor({ [ROUTE]: json({ code: "other" }, 503) });

    expect(
      (await errorOf(api.closeAndRetry(ID, "defect", 7))).message,
    ).toContain("HTTP 503");
  });

  test("fails on a 503 without a readable body", async () => {
    const { api } = clientFor({
      [ROUTE]: new Response("not json", { status: 503 }),
    });

    expect(
      (await errorOf(api.closeAndRetry(ID, "defect", 7))).message,
    ).toContain("HTTP 503");
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect(
      (await errorOf(api.closeAndRetry(ID, "defect", 7))).message,
    ).toContain("HTTP 500");
  });
});

describe("closeAndCancel", () => {
  const ROUTE = `POST /api/work-items/${ID}/close-and-cancel`;

  test("sends the reason of the close and the confirmed pull request, and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.closeAndCancel(ID, "defect", 7);

    expect([result, calls[0]?.body]).toEqual([
      { kind: "ok" },
      { reason: "defect", prNumber: 7 },
    ]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.closeAndCancel(ID, "defect", 7)).toEqual({
      kind: "not_found",
    });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_closable" }, 409),
    });

    expect(await api.closeAndCancel(ID, "defect", 7)).toEqual({
      kind: "conflict",
      reason: "refused",
    });
  });

  test.each([
    ["not_retryable", "refused"],
    ["closed_not_finished", "closed_not_finished"],
    ["pr_changed", "pr_changed"],
  ] as const)(
    "tells how the conflict stopped on 409 (%s)",
    async (reason, expected) => {
      const { api } = clientFor({
        [ROUTE]: json({ error: "Conflict", reason }, 409),
      });

      expect(await api.closeAndCancel(ID, "defect", 7)).toEqual({
        kind: "conflict",
        reason: expected,
      });
    },
  );

  test("returns a failure of the close on 503", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ code: "close_failed" }, 503),
    });

    expect(await api.closeAndCancel(ID, "defect", 7)).toEqual({
      kind: "close_failed",
    });
  });

  test("returns an unconfirmed close on 503 with that code", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ code: "close_unconfirmed" }, 503),
    });

    expect(await api.closeAndCancel(ID, "defect", 7)).toEqual({
      kind: "close_unconfirmed",
    });
  });

  test("fails on a 503 with a code that is not known", async () => {
    const { api } = clientFor({ [ROUTE]: json({ code: "other" }, 503) });

    expect(
      (await errorOf(api.closeAndCancel(ID, "defect", 7))).message,
    ).toContain("HTTP 503");
  });

  test("fails on a 503 without a readable body", async () => {
    const { api } = clientFor({
      [ROUTE]: new Response("not json", { status: 503 }),
    });

    expect(
      (await errorOf(api.closeAndCancel(ID, "defect", 7))).message,
    ).toContain("HTTP 503");
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect(
      (await errorOf(api.closeAndCancel(ID, "defect", 7))).message,
    ).toContain("HTTP 500");
  });
});

describe("confirm", () => {
  const ROUTE = `POST /api/work-items/${ID}/confirm`;

  test("sends the run that the person saw, and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.confirm(ID, ID);

    expect([result, calls[0]?.body]).toEqual([{ kind: "ok" }, { runId: ID }]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.confirm(ID, ID)).toEqual({ kind: "not_found" });
  });

  test.each(["not_confirmable", "run_changed"] as const)(
    "returns the reason of the conflict on 409 (%s)",
    async (reason) => {
      const { api } = clientFor({
        [ROUTE]: json({ error: "Conflict", reason }, 409),
      });

      expect(await api.confirm(ID, ID)).toEqual({ kind: "conflict", reason });
    },
  );

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.confirm(ID, ID))).message).toContain("HTTP 500");
  });
});

describe("requestReviewPost", () => {
  const ROUTE = `POST /api/work-items/${ID}/review-post`;

  test("sends the run that the person saw, and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.requestReviewPost(ID, ID);

    expect([result, calls[0]?.body]).toEqual([{ kind: "ok" }, { runId: ID }]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.requestReviewPost(ID, ID)).toEqual({ kind: "not_found" });
  });

  test.each([
    "not_postable",
    "run_changed",
    "pull_request_not_open",
    "head_moved",
  ] as const)(
    "returns the reason of the conflict on 409 (%s)",
    async (reason) => {
      const { api } = clientFor({
        [ROUTE]: json({ error: "Conflict", reason }, 409),
      });

      expect(await api.requestReviewPost(ID, ID)).toEqual({
        kind: "conflict",
        reason,
      });
    },
  );

  test("returns that the pull request could not be read on 503 with that code", async () => {
    const { api } = clientFor({ [ROUTE]: json({ code: "read_failed" }, 503) });

    expect(await api.requestReviewPost(ID, ID)).toEqual({
      kind: "read_failed",
    });
  });

  test("fails on a 503 without that code", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 503) });

    expect((await errorOf(api.requestReviewPost(ID, ID))).message).toContain(
      "HTTP 503",
    );
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.requestReviewPost(ID, ID))).message).toContain(
      "HTTP 500",
    );
  });
});

describe("requestRereview", () => {
  const ROUTE = `POST /api/work-items/${ID}/rereview`;

  test("returns ok on 204", async () => {
    const { api } = clientFor({ [ROUTE]: noContent() });

    expect(await api.requestRereview(ID)).toEqual({ kind: "ok" });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "auto_merge_enabled" }, 409),
    });

    expect(await api.requestRereview(ID)).toEqual({
      kind: "conflict",
      reason: "auto_merge_enabled",
    });
  });

  test("returns that the pull request could not be read on 503 with that code", async () => {
    const { api } = clientFor({ [ROUTE]: json({ code: "read_failed" }, 503) });

    expect(await api.requestRereview(ID)).toEqual({ kind: "read_failed" });
  });

  test("fails on a 503 without that code", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 503) });

    expect((await errorOf(api.requestRereview(ID))).message).toContain(
      "HTTP 503",
    );
  });
});

describe("continueWorkItem", () => {
  const ROUTE = `POST /api/work-items/${ID}/continue`;

  test("sends the stop that the person saw and the note, and returns ok on 204", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    const result = await api.continueWorkItem(ID, ID, "Use the second.");

    expect([result, calls[0]?.body]).toEqual([
      { kind: "ok" },
      { inputRequestId: ID, note: "Use the second." },
    ]);
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.continueWorkItem(ID, ID, "")).toEqual({
      kind: "not_found",
    });
  });

  test("returns the errors of the fields on 400", async () => {
    const errors = [{ field: "note", code: "too_long", max: 10_000 } as const];
    const { api } = clientFor({ [ROUTE]: json({ errors }, 400) });

    expect(await api.continueWorkItem(ID, ID, "x")).toEqual({
      kind: "invalid",
      errors,
    });
  });

  test.each(["not_continuable", "input_request_changed"] as const)(
    "returns the reason of the conflict on 409 (%s)",
    async (reason) => {
      const { api } = clientFor({
        [ROUTE]: json({ error: "Conflict", reason }, 409),
      });

      expect(await api.continueWorkItem(ID, ID, "")).toEqual({
        kind: "conflict",
        reason,
      });
    },
  );

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.continueWorkItem(ID, ID, ""))).message).toContain(
      "HTTP 500",
    );
  });
});

describe("decideLeftoverIssue", () => {
  const ROUTE = `POST /api/work-items/${ID}/leftover-issue`;

  test.each(["close", "keep"] as const)(
    "sends the choice (%s)",
    async (action) => {
      const { api, calls } = clientFor({ [ROUTE]: noContent() });

      const result = await api.decideLeftoverIssue(ID, action);

      expect([result, calls.at(-1)?.body]).toEqual([
        { kind: "ok" },
        { action },
      ]);
    },
  );

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.decideLeftoverIssue(ID, "close")).toEqual({
      kind: "not_found",
    });
  });

  test("returns the reason on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json(
        { error: "Conflict", reason: "issue_in_other_repository" },
        409,
      ),
    });

    expect(await api.decideLeftoverIssue(ID, "close")).toEqual({
      kind: "conflict",
      reason: "issue_in_other_repository",
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect(
      (await errorOf(api.decideLeftoverIssue(ID, "close"))).message,
    ).toContain("HTTP 500");
  });
});

describe("acknowledgeIssueChanges", () => {
  const SEEN = "2026-12-10T10:00:00.000Z";
  const ROUTE = `POST /api/work-items/${ID}/issue-changes/ack`;

  test("returns ok on 204", async () => {
    const { api } = clientFor({ [ROUTE]: noContent() });

    expect(await api.acknowledgeIssueChanges(ID, SEEN)).toEqual({ kind: "ok" });
  });

  test("sends the time of the change that the person saw", async () => {
    const { api, calls } = clientFor({ [ROUTE]: noContent() });

    await api.acknowledgeIssueChanges(ID, SEEN);

    expect(calls.at(-1)?.body).toEqual({ latestAt: SEEN });
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.acknowledgeIssueChanges(ID, SEEN)).toEqual({
      kind: "not_found",
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect(
      (await errorOf(api.acknowledgeIssueChanges(ID, SEEN))).message,
    ).toContain("HTTP 500");
  });
});

describe("withdrawChangeRequest", () => {
  const ROUTE = `DELETE /api/work-items/${ID}/change-request`;

  test("returns ok on 204", async () => {
    const { api } = clientFor({ [ROUTE]: noContent() });

    expect(await api.withdrawChangeRequest(ID)).toEqual({ kind: "ok" });
  });

  test("returns not found on 404", async () => {
    const { api } = clientFor({ [ROUTE]: json({ error: "Not Found" }, 404) });

    expect(await api.withdrawChangeRequest(ID)).toEqual({ kind: "not_found" });
  });

  test("returns the reason of the conflict on 409", async () => {
    const { api } = clientFor({
      [ROUTE]: json({ error: "Conflict", reason: "not_withdrawable" }, 409),
    });

    expect(await api.withdrawChangeRequest(ID)).toEqual({
      kind: "conflict",
      reason: "not_withdrawable",
    });
  });

  test("fails on an unexpected status", async () => {
    const { api } = clientFor({ [ROUTE]: json({}, 500) });

    expect((await errorOf(api.withdrawChangeRequest(ID))).message).toContain(
      "HTTP 500",
    );
  });
});

describe("setAutoRun", () => {
  test.each([true, false])(
    "sends only the autoRun setting (%p)",
    async (on) => {
      const { api, calls } = clientFor({
        "PATCH /api/factory/settings": noContent(),
      });

      await api.setAutoRun(on);

      expect(calls[0]?.body).toEqual({ autoRun: on });
    },
  );

  test("fails when the server does not accept it", async () => {
    const { api } = clientFor({ "PATCH /api/factory/settings": json({}, 400) });

    expect((await errorOf(api.setAutoRun(true))).message).toContain("HTTP 400");
  });
});

describe("failures of the connection", () => {
  test("names the URL and the way to start the server when it cannot connect", async () => {
    const api = createClient(DEFAULT_URL, async () => {
      throw new Error("Unable to connect");
    });

    const error = await errorOf(api.listWorkItems());

    expect([error.message, error.hint, error.exitCode]).toEqual([
      "AFK Factory に接続できませんでした（http://127.0.0.1:23500）。",
      "サーバーを起動してください: bun start\n別の接続先は AFK_FACTORY_URL で指せます。",
      5,
    ]);
  });

  test("tells to restart the server on an unexpected status", async () => {
    const { api } = clientFor({ "GET /api/factory": json({}, 404) });

    const error = await errorOf(api.getFactory());

    expect([error.message, error.hint?.includes("bun start")]).toEqual([
      "AFK Factory が想定外の応答を返しました（HTTP 404）。",
      true,
    ]);
  });

  test("tells the allowed hosts when the request is forbidden", async () => {
    const { api } = clientFor({
      "GET /api/products": json({ error: "Forbidden" }, 403),
    });

    expect((await errorOf(api.listProducts())).message).toBe(
      "AFK Factory が要求を拒否しました（HTTP 403）。",
    );
  });

  test("tells to restart the server when the body is not JSON", async () => {
    const { api } = clientFor({
      "GET /api/work-items": new Response("<html></html>", { status: 200 }),
    });

    expect((await errorOf(api.listWorkItems())).message).toContain("HTTP 200");
  });

  // 本文が JSON の `null` のとき、読み方が型どおりの形を前提に落ちる操作。落ちずに、想定外の応答として終える。
  test.each([
    [
      "listRuns (200)",
      (api: AfkApi) => api.listRuns(ID),
      `GET /api/work-items/${ID}/runs`,
      200,
    ],
    [
      "listProducts (200)",
      (api: AfkApi) => api.listProducts(),
      "GET /api/products",
      200,
    ],
    [
      "addWorkItem (201)",
      (api: AfkApi) => api.addWorkItem(INPUT, false),
      "POST /api/work-items",
      201,
    ],
    [
      "addWorkItem (400)",
      (api: AfkApi) => api.addWorkItem(INPUT, false),
      "POST /api/work-items",
      400,
    ],
    [
      "checkWorkItemReadiness (400)",
      (api: AfkApi) => api.checkWorkItemReadiness(INPUT),
      "POST /api/work-items/readiness",
      400,
    ],
    [
      "updateWorkItem (400)",
      (api: AfkApi) => api.updateWorkItem(ID, { title: "x" }),
      `PATCH /api/work-items/${ID}`,
      400,
    ],
    [
      "continueWorkItem (400)",
      (api: AfkApi) => api.continueWorkItem(ID, OTHER, ""),
      `POST /api/work-items/${ID}/continue`,
      400,
    ],
    [
      "requestChanges (400)",
      (api: AfkApi) => api.requestChanges(ID, "x"),
      `POST /api/work-items/${ID}/change-request`,
      400,
    ],
    [
      "getMetricsSeries (400)",
      (api: AfkApi) =>
        api.getMetricsSeries({
          since: "2026-12-01",
          until: undefined,
          by: "day",
        }),
      "GET /api/metrics/series?since=2026-12-01&by=day",
      400,
    ],
    [
      "getRepeatedFailures (400)",
      (api: AfkApi) =>
        api.getRepeatedFailures({
          since: undefined,
          until: undefined,
          claudeCodeVersion: undefined,
        }),
      "GET /api/repeated-failures",
      400,
    ],
    [
      "withdrawChangeRequest (409)",
      (api: AfkApi) => api.withdrawChangeRequest(ID),
      `DELETE /api/work-items/${ID}/change-request`,
      409,
    ],
  ])(
    "%s ends as an unexpected response when the body is null",
    async (_name, call, route, status) => {
      const { api } = clientFor({ [route]: json(null, status) });

      const error = await errorOf(call(api));

      expect(error.message).toBe(
        `AFK Factory が想定外の応答を返しました（HTTP ${status}）。`,
      );
    },
  );

  // 400 の本文が `errors` の並びを持たないとき、`invalid` にせず、想定外の応答として終える。
  const FIELD_ERROR_OPERATIONS: readonly (readonly [
    string,
    (api: AfkApi) => Promise<unknown>,
    string,
  ])[] = [
    [
      "addWorkItem",
      (api) => api.addWorkItem(INPUT, false),
      "POST /api/work-items",
    ],
    [
      "checkWorkItemReadiness",
      (api) => api.checkWorkItemReadiness(INPUT),
      "POST /api/work-items/readiness",
    ],
    [
      "updateWorkItem",
      (api) => api.updateWorkItem(ID, { title: "x" }),
      `PATCH /api/work-items/${ID}`,
    ],
    [
      "continueWorkItem",
      (api) => api.continueWorkItem(ID, OTHER, ""),
      `POST /api/work-items/${ID}/continue`,
    ],
    [
      "requestChanges",
      (api) => api.requestChanges(ID, "x"),
      `POST /api/work-items/${ID}/change-request`,
    ],
    [
      "getMetricsSeries",
      (api) =>
        api.getMetricsSeries({
          since: "2026-12-01",
          until: undefined,
          by: "day",
        }),
      "GET /api/metrics/series?since=2026-12-01&by=day",
    ],
    [
      "getRepeatedFailures",
      (api) =>
        api.getRepeatedFailures({
          since: undefined,
          until: undefined,
          claudeCodeVersion: undefined,
        }),
      "GET /api/repeated-failures",
    ],
  ];

  test.each(
    FIELD_ERROR_OPERATIONS.flatMap(([name, call, route]) =>
      [
        ["an empty object", {}],
        ["an array", []],
        ["errors that is not an array", { errors: "x" }],
      ].map(
        ([shape, body]): readonly [
          string,
          (api: AfkApi) => Promise<unknown>,
          string,
          unknown,
          unknown,
        ] => [name, call, route, shape, body],
      ),
    ),
  )(
    "%s ends as an unexpected response when a 400 has %s",
    async (_name, call, route, _shape, body) => {
      const { api } = clientFor({ [route]: json(body, 400) });

      const error = await errorOf(call(api));

      expect(error.message).toBe(
        "AFK Factory が想定外の応答を返しました（HTTP 400）。",
      );
    },
  );

  test("lets the CliError of a reader through as it is", async () => {
    const { api } = clientFor({
      [`POST /api/work-items/${ID}/review-post`]: json({ error: "x" }, 503),
    });

    const error = await errorOf(api.requestReviewPost(ID, OTHER));

    expect(error.message).toBe(
      "AFK Factory が想定外の応答を返しました（HTTP 503）。",
    );
  });

  test.each([
    [
      "listWorkItems",
      (api: AfkApi) => api.listWorkItems(),
      "GET /api/work-items",
    ],
    [
      "listFinishedWorkItems",
      (api: AfkApi) =>
        api.listFinishedWorkItems({ limit: 50, productId: undefined }),
      "GET /api/work-items/done?limit=50",
    ],
    [
      "getWorkItem",
      (api: AfkApi) => api.getWorkItem(ID),
      `GET /api/work-items/${ID}`,
    ],
    [
      "listRuns",
      (api: AfkApi) => api.listRuns(ID),
      `GET /api/work-items/${ID}/runs`,
    ],
    ["listProducts", (api: AfkApi) => api.listProducts(), "GET /api/products"],
    ["getFactory", (api: AfkApi) => api.getFactory(), "GET /api/factory"],
    [
      "getMetrics",
      (api: AfkApi) => api.getMetrics({ since: undefined, until: undefined }),
      "GET /api/metrics",
    ],
    [
      "getMetricsSeries",
      (api: AfkApi) =>
        api.getMetricsSeries({
          since: "2026-12-01",
          until: undefined,
          by: "day",
        }),
      "GET /api/metrics/series?since=2026-12-01&by=day",
    ],
    [
      "getRepeatedFailures",
      (api: AfkApi) =>
        api.getRepeatedFailures({
          since: undefined,
          until: undefined,
          claudeCodeVersion: undefined,
        }),
      "GET /api/repeated-failures",
    ],
    [
      "listLeftoverIssues",
      (api: AfkApi) => api.listLeftoverIssues(),
      "GET /api/work-items/leftover-issues",
    ],
    [
      "getAuditProposals",
      (api: AfkApi) =>
        api.getAuditProposals({ since: undefined, until: undefined }),
      "GET /api/audit-proposals",
    ],
    [
      "listSettingChanges",
      (api: AfkApi) =>
        api.listSettingChanges({
          since: undefined,
          until: undefined,
          limit: 50,
        }),
      "GET /api/setting-changes?limit=50",
    ],
  ])("%s fails on an unexpected status", async (_name, call, route) => {
    const { api } = clientFor({ [route]: json({}, 500) });

    expect((await errorOf(call(api))).exitCode).toBe(1);
  });
});

// 何も答えず、止められたときだけ終わる送り先。
const NEVER: Transport = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

describe("the time to wait", () => {
  const TIMEOUTS = { read: 10, write: 20, slow: 30 };

  test("gives up on a read that is not answered", async () => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(api.listWorkItems());

    expect([error.message, error.exitCode]).toEqual([
      "AFK Factory から、0.01秒待っても答えがありませんでした（http://127.0.0.1:23500）。",
      5,
    ]);
  });

  test("tells that a change may have been done on the server", async () => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect(error.hint).toContain(
      "変更の操作はサーバー側で完了している可能性があります。",
    );
  });

  test("does not say that a read may have been done", async () => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(api.listWorkItems());

    expect(error.hint).not.toContain("変更の操作");
  });

  // 終了コード 5 は、何も変わっておらず、やり直せることである。
  test("does not say that a change which was not answered can be run again", async () => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect(error.exitCode).toBe(1);
  });

  test("says that a check which was not answered can be run again, as it changes nothing", async () => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(api.checkWorkItemReadiness(INPUT));

    expect(error.exitCode).toBe(5);
  });

  // Bun の `fetch` が投げる形。接続の拒否は ECONNREFUSED、送った後に切れれば ECONNRESET である。
  const failingWith = (code: string): Transport => {
    return async () => {
      throw Object.assign(new TypeError("failed"), { code });
    };
  };

  test.each<[string, 1 | 5]>([
    ["ECONNREFUSED", 5],
    ["ECONNRESET", 1],
  ])("ends a change that failed with %s with %i", async (code, exitCode) => {
    const api = createClient(DEFAULT_URL, failingWith(code), TIMEOUTS);

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect(error.exitCode).toBe(exitCode);
  });

  test("ends a read that was cut off with 5", async () => {
    const api = createClient(DEFAULT_URL, failingWith("ECONNRESET"), TIMEOUTS);

    const error = await errorOf(api.listWorkItems());

    expect(error.exitCode).toBe(5);
  });

  // 本文を読む途中で、切れるか、時間切れになる応答。Bun の `fetch` が投げる形である。
  const cutBody = (error: unknown, status: number) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(error);
        },
      }),
      { status },
    );
  const reset = Object.assign(new TypeError("cut"), { code: "ECONNRESET" });
  const timedOut = new DOMException("timed out", "TimeoutError");

  test.each<[string, unknown, string]>([
    ["cut off", reset, "接続できませんでした"],
    ["timed out", timedOut, "答えがありませんでした"],
  ])(
    "takes a body that was %s as a failure of the connection",
    async (_name, thrown, message) => {
      const api = createClient(DEFAULT_URL, async () => cutBody(thrown, 200));

      const error = await errorOf(api.listWorkItems());

      expect([error.message.includes(message), error.exitCode]).toEqual([
        true,
        5,
      ]);
    },
  );

  test.each<[string, unknown]>([
    ["cut off", reset],
    ["timed out", timedOut],
  ])(
    "does not say that a change can be run again when its body was %s",
    async (_name, thrown) => {
      const api = createClient(DEFAULT_URL, async () => cutBody(thrown, 201));

      const error = await errorOf(api.addWorkItem(INPUT, false));

      expect(error.exitCode).toBe(1);
    },
  );

  test("says that the connection was cut off when a change was sent and not answered", async () => {
    const api = createClient(DEFAULT_URL, failingWith("ECONNRESET"), TIMEOUTS);

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect([error.message, error.hint]).toEqual([
      "AFK Factory との接続が、答えの前に切れました（http://127.0.0.1:23500）。",
      "変更の操作はサーバー側で完了している可能性があります。afkctl list か afkctl show で確認してから、やり直してください。",
    ]);
  });

  test("says that it could not connect when the connection for a change is refused", async () => {
    const api = createClient(
      DEFAULT_URL,
      failingWith("ECONNREFUSED"),
      TIMEOUTS,
    );

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect(error.message).toBe(
      "AFK Factory に接続できませんでした（http://127.0.0.1:23500）。",
    );
  });

  // 1つの呼び出しで複数の変更を送ると、前の変更は済んでいる。
  test.each<[string, (api: AfkApi) => Promise<unknown>]>([
    ["a change", (api) => api.addWorkItem(INPUT, false)],
    ["a read", (api) => api.listWorkItems()],
  ])(
    "does not say that the command can be run again when %s is refused after a change",
    async (_name, next) => {
      let requests = 0;
      const api = createClient(
        DEFAULT_URL,
        async () => {
          requests += 1;
          if (requests === 1) return json({ id: ID }, 201);
          throw Object.assign(new TypeError("failed"), {
            code: "ECONNREFUSED",
          });
        },
        TIMEOUTS,
      );
      await api.addWorkItem(INPUT, false);

      const error = await errorOf(next(api));

      expect(error.exitCode).toBe(1);
    },
  );

  test.each<[string, (api: AfkApi) => Promise<unknown>, string]>([
    ["a read of an item", (api) => api.getWorkItem(ID), "0.01秒"],
    ["adding", (api) => api.addWorkItem(INPUT, false), "0.02秒"],
    ["editing", (api) => api.updateWorkItem(ID, { title: "t" }), "0.02秒"],
    ["moving", (api) => api.moveWorkItem(ID, null), "0.02秒"],
    ["holding", (api) => api.act("hold", ID), "0.02秒"],
    ["releasing", (api) => api.act("release", ID), "0.02秒"],
    ["changing auto-run", (api) => api.setAutoRun(true), "0.02秒"],
    ["retrying", (api) => api.act("retry", ID), "0.03秒"],
    ["pausing", (api) => api.act("pause", ID), "0.03秒"],
    ["resuming", (api) => api.act("resume", ID), "0.03秒"],
    ["canceling", (api) => api.act("cancel", ID), "0.03秒"],
    ["uncanceling", (api) => api.act("uncancel", ID), "0.03秒"],
    [
      "closing and retrying",
      (api) => api.closeAndRetry(ID, "other", 7),
      "0.03秒",
    ],
    [
      "closing and canceling",
      (api) => api.closeAndCancel(ID, "other", 7),
      "0.03秒",
    ],
    ["requesting changes", (api) => api.requestChanges(ID, "a"), "0.02秒"],
    ["resolving a conflict", (api) => api.resolveConflict(ID), "0.02秒"],
    ["withdrawing a request", (api) => api.withdrawChangeRequest(ID), "0.02秒"],
    ["deleting", (api) => api.deleteWorkItem(ID), "0.03秒"],
    ["restoring", (api) => api.restoreWorkItem(ID), "0.03秒"],
  ])("waits as long as %s needs", async (_case, call, waited) => {
    const api = createClient(DEFAULT_URL, NEVER, TIMEOUTS);

    const error = await errorOf(call(api));

    expect(error.message).toContain(waited);
  });

  test.each([
    ["seconds", 15_000, "15秒"],
    ["minutes", 720_000, "12分"],
  ])("writes the wait in %s", async (_case, ms, text) => {
    const api = createClient(
      DEFAULT_URL,
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      { read: ms, write: ms, slow: ms },
    );

    const error = await errorOf(api.listWorkItems());

    expect(error.message).toContain(`${text}待っても`);
  });
});

describe("the options of every request", () => {
  test("never follow a redirect", async () => {
    const seen: (RequestRedirect | undefined)[] = [];
    const api = createClient(DEFAULT_URL, async (_input, init) => {
      seen.push(init?.redirect);
      return json({ items: [] });
    });

    await api.listProducts();

    expect(seen).toEqual(["error"]);
  });

  test("carry a signal that stops the request", async () => {
    const seen: boolean[] = [];
    const api = createClient(DEFAULT_URL, async (_input, init) => {
      seen.push(init?.signal instanceof AbortSignal);
      return json({ items: [] });
    });

    await api.listProducts();

    expect(seen).toEqual([true]);
  });

  test("tell that the server tried to move the request elsewhere", async () => {
    const api = createClient(DEFAULT_URL, async () => {
      throw Object.assign(new TypeError("redirect"), {
        code: "UnexpectedRedirect",
      });
    });

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect([error.message, error.exitCode]).toEqual([
      "AFK Factory の接続先が別の宛先へ移そうとしました（http://127.0.0.1:23500）。",
      1,
    ]);
  });

  test("tell that the description is too large for a 413", async () => {
    const { api } = clientFor({ "POST /api/work-items": json({}, 413) });

    const error = await errorOf(api.addWorkItem(INPUT, false));

    expect([error.message, error.hint]).toEqual([
      "説明が大きすぎてサーバーが受け取れませんでした（HTTP 413）。要求の本文は 512 KiB までです。",
      "説明を短くしてください。",
    ]);
  });

  test("do not advise a restart for a 413 of an edit", async () => {
    const { api } = clientFor({
      [`PATCH /api/work-items/${ID}`]: json({}, 413),
    });

    const error = await errorOf(api.updateWorkItem(ID, { description: "x" }));

    expect(error.hint).not.toContain("bun start");
  });

  test("treat an error that is not about the network as a failure to connect", async () => {
    const api = createClient(DEFAULT_URL, async () => {
      throw "not an error object";
    });

    expect((await errorOf(api.listProducts())).message).toContain(
      "接続できませんでした",
    );
  });
});

describe("readGithubNow", () => {
  test("sends an empty body and returns the state of the reads", async () => {
    const state = {
      issues: { enabled: true, reading: true, lastReadAt: null, failed: false },
      pullRequests: {
        enabled: false,
        reading: false,
        lastReadAt: null,
        failed: false,
        failures: [],
      },
    };
    const { api, calls } = clientFor({
      "POST /api/github-intake": json(state),
    });

    expect([await api.readGithubNow(), calls[0]?.body]).toEqual([state, {}]);
  });

  test("fails when the server does not accept it", async () => {
    const { api } = clientFor({ "POST /api/github-intake": json({}, 400) });

    expect((await errorOf(api.readGithubNow())).message).toContain("HTTP 400");
  });
});

describe("createSignInCode", () => {
  const ROUTE = "POST /api/sign-in/codes";

  test("returns the code that the server made", async () => {
    const { api } = clientFor({ [ROUTE]: json({ code: "once" }, 201) });

    expect(await api.createSignInCode()).toBe("once");
  });
});

describe("a server that refuses the access key", () => {
  const refused = {
    "GET /api/factory": json({ error: "Unauthorized" }, 401),
  };

  test("says that the key was not accepted", async () => {
    const api = createClient(DEFAULT_URL, fakeServer(refused).transport);

    expect((await errorOf(api.getFactory())).message).toBe(
      "AFK Factory がアクセスキーを受け付けませんでした（HTTP 401、http://127.0.0.1:23500）。",
    );
  });

  test("names the key file it read and why it may differ", async () => {
    const api = createClient(
      DEFAULT_URL,
      fakeServer(refused).transport,
      undefined,
      "/data/access-keys/23500",
    );

    expect((await errorOf(api.getFactory())).hint?.split("\n")).toEqual([
      "読んだ鍵のファイル: /data/access-keys/23500",
      "サーバーと XDG_DATA_HOME が違うと、別のファイルを読みます。サーバーを起こした環境と、値を揃えてください。",
      "ファイルがなければ、サーバーを起こし直すと作られます。",
    ]);
  });
});
