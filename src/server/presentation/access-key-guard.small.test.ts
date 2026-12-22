import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import { accessKeyGuard } from "@/server/presentation/access-key-guard";

const app = new Hono()
  .use(accessKeyGuard((token) => token === "right"))
  .get("/thing", (c) => c.json({ ok: true }, 200));

function get(headers: Record<string, string> = {}) {
  return app.request("/thing", { headers });
}

describe("accessKeyGuard", () => {
  test("lets a request with the key through", async () => {
    const response = await get({ Authorization: "Bearer right" });

    expect(response.status).toBe(200);
  });

  test.each<[string, Record<string, string>]>([
    ["no header", {}],
    ["another key", { Authorization: "Bearer wrong" }],
    ["another scheme", { Authorization: "Basic right" }],
    ["the key without a scheme", { Authorization: "right" }],
    ["the key in a cookie", { Cookie: "access-key=right" }],
  ])("answers 401 to %s", async (_case, headers) => {
    expect((await get(headers)).status).toBe(401);
  });

  test("answers with a fixed body", async () => {
    expect(await (await get()).json()).toEqual({ error: "Unauthorized" });
  });

  test("names the scheme without pointing at an authorization server", async () => {
    const response = await get();

    expect(response.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="afk-factory"',
    );
  });
});
