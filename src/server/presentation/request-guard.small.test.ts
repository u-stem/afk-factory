import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { requestGuard } from "@/server/presentation/request-guard";

const HOST = "127.0.0.1:3000";

function createApp() {
  return new Hono().use(requestGuard).all("*", (c) => c.text("passed"));
}

async function statusOf(init: RequestInit): Promise<number> {
  const response = await createApp().request("/api/work-items", init);
  return response.status;
}

describe("requestGuard", () => {
  test.each<[string, Record<string, string>]>([
    ["no Origin or Sec-Fetch-Site", { Host: HOST }],
    ["localhost without a port", { Host: "localhost" }],
    ["any port", { Host: "127.0.0.1:49152" }],
    [
      "same-origin browser request",
      {
        Host: HOST,
        Origin: `http://${HOST}`,
        "Sec-Fetch-Site": "same-origin",
      },
    ],
  ])("passes requests from this server (%s)", async (_case, headers) => {
    expect(await statusOf({ headers })).toBe(200);
  });

  test.each<[string, Record<string, string>]>([
    ["no Host", {}],
    ["another host", { Host: "evil.test" }],
    [
      "host that starts with the loopback address",
      { Host: "127.0.0.1.evil.test" },
    ],
    ["another origin", { Host: HOST, Origin: "http://evil.test" }],
    ["origin on another port", { Host: HOST, Origin: "http://127.0.0.1:4000" }],
    ["opaque origin", { Host: HOST, Origin: "null" }],
    ["cross-site fetch", { Host: HOST, "Sec-Fetch-Site": "cross-site" }],
    ["same-site fetch", { Host: HOST, "Sec-Fetch-Site": "same-site" }],
  ])("rejects requests from elsewhere (%s)", async (_case, headers) => {
    expect(await statusOf({ headers })).toBe(403);
  });

  test.each<[string, Record<string, string>]>([
    ["text/plain", { "Content-Type": "text/plain" }],
    ["form", { "Content-Type": "application/x-www-form-urlencoded" }],
    ["JSON-LD", { "Content-Type": "application/ld+json" }],
    ["JSON sequence", { "Content-Type": "application/json-seq" }],
    ["no Content-Type", {}],
  ])("rejects a POST body that is not JSON (%s)", async (_case, headers) => {
    const status = await statusOf({
      method: "POST",
      headers: { Host: HOST, ...headers },
      body: "{}",
    });

    expect(status).toBe(415);
  });

  test("passes a POST body declared as JSON with a charset", async () => {
    const status = await statusOf({
      method: "POST",
      headers: {
        Host: HOST,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: "{}",
    });

    expect(status).toBe(200);
  });

  test.each(["PUT", "PATCH"])(
    "rejects a %s body that is not JSON",
    async (method) => {
      const status = await statusOf({
        method,
        headers: { Host: HOST, "Content-Type": "text/plain" },
        body: "{}",
      });

      expect(status).toBe(415);
    },
  );

  test("passes a PUT body declared as JSON", async () => {
    const status = await statusOf({
      method: "PUT",
      headers: { Host: HOST, "Content-Type": "application/json" },
      body: "{}",
    });

    expect(status).toBe(200);
  });

  test("does not require a Content-Type on a GET", async () => {
    const status = await statusOf({ method: "GET", headers: { Host: HOST } });

    expect(status).toBe(200);
  });
});
