import { describe, expect, test } from "bun:test";

import {
  type AfkApi,
  createClient,
  DEFAULT_URL,
  parseBaseUrl,
  type UpdateResult,
} from "@/cli/client";
import { CliError } from "@/cli/errors";
import {
  detail,
  factory,
  fakeServer,
  json,
  noContent,
  product,
  type Route,
  run,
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
    ["not a URL", "localhost"],
    ["not http", "ftp://127.0.0.1"],
  ])("rejects a URL that is %s as a usage error", (_case, text) => {
    expect(() => parseBaseUrl(text)).toThrow(CliError);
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

  test.each(OPERATIONS)(
    "%s returns conflict on 409",
    async (_name, route, call) => {
      const { api } = clientFor({ [route]: json({ error: "Conflict" }, 409) });

      expect(await call(api)).toEqual({ kind: "conflict" });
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
      "afk-factory に接続できませんでした（http://127.0.0.1:23500）。",
      "サーバーを起動してください: bun start\n別の接続先は AFK_FACTORY_URL で指せます。",
      1,
    ]);
  });

  test("tells to restart the server on an unexpected status", async () => {
    const { api } = clientFor({ "GET /api/factory": json({}, 404) });

    const error = await errorOf(api.getFactory());

    expect([error.message, error.hint?.includes("bun start")]).toEqual([
      "afk-factory が想定外の応答を返しました（HTTP 404）。",
      true,
    ]);
  });

  test("tells the allowed hosts when the request is forbidden", async () => {
    const { api } = clientFor({
      "GET /api/products": json({ error: "Forbidden" }, 403),
    });

    expect((await errorOf(api.listProducts())).message).toBe(
      "afk-factory が要求を断りました（HTTP 403）。",
    );
  });

  test("tells to restart the server when the body is not JSON", async () => {
    const { api } = clientFor({
      "GET /api/work-items": new Response("<html></html>", { status: 200 }),
    });

    expect((await errorOf(api.listWorkItems())).message).toContain("HTTP 200");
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
  ])("%s fails on an unexpected status", async (_name, call, route) => {
    const { api } = clientFor({ [route]: json({}, 500) });

    expect((await errorOf(call(api))).exitCode).toBe(1);
  });
});
