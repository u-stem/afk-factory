import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import {
  agentRequestGuard,
  requestGuard,
} from "@/server/presentation/request-guard";

const HOST = "127.0.0.1:3000";

function createApp() {
  return new Hono().use(requestGuard).all("*", (c) => c.text("passed"));
}

async function statusOf(
  init: RequestInit,
  path = "/api/work-items",
): Promise<number> {
  const response = await createApp().request(path, init);
  return response.status;
}

describe("requestGuard", () => {
  test.each<[string, Record<string, string>]>([
    ["no Origin or Sec-Fetch-Site", { Host: HOST }],
    ["the loopback address without a port", { Host: "127.0.0.1" }],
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
    // `localhost` は `::1` にも解決され、そちらで待ち受けるほかのものが、同じオリジンになる。
    ["localhost", { Host: "localhost:3000" }],
    ["localhost without a port", { Host: "localhost" }],
    ["the Mac as a sandbox names it", { Host: "host.docker.internal:3000" }],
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

  const MULTIPART = "multipart/form-data; boundary=x";

  test.each([
    ["multipart to the route with images", "", MULTIPART, 200],
    ["JSON to the route with images", "", "application/json", 415],
    ["multipart to a path below it", "/x", MULTIPART, 415],
  ])(
    "takes multipart only on the route with images (%s)",
    async (_case, suffix, type, expected) => {
      const status = await statusOf(
        {
          method: "POST",
          headers: { Host: HOST, "Content-Type": type },
          body: "x",
        },
        `/api/work-items/with-images${suffix}`,
      );

      expect(status).toBe(expected);
    },
  );

  test("rejects multipart to the other routes", async () => {
    const status = await statusOf({
      method: "POST",
      headers: { Host: HOST, "Content-Type": MULTIPART },
      body: "x",
    });

    expect(status).toBe(415);
  });

  test("rejects multipart from another origin on the route with images", async () => {
    const status = await statusOf(
      {
        method: "POST",
        headers: {
          Host: HOST,
          "Content-Type": MULTIPART,
          Origin: "http://evil.test",
        },
        body: "x",
      },
      "/api/work-items/with-images",
    );

    expect(status).toBe(403);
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
});

describe("agentRequestGuard", () => {
  const statusFor = async (headers: Record<string, string>) => {
    const app = new Hono()
      .use(agentRequestGuard)
      .all("*", (c) => c.text("passed"));
    return (await app.request("/agent-telemetry", { headers })).status;
  };

  // VM の中からの要求は、送り方によって、`Host` が書き換わることがある。
  test.each([HOST, "localhost:3000", "localhost", "host.docker.internal:3000"])(
    "passes an agent that calls %s",
    async (host) => {
      expect(await statusFor({ Host: host })).toBe(200);
    },
  );

  test.each<[string, Record<string, string>]>([
    ["another host", { Host: "evil.test" }],
    ["a host that starts with localhost", { Host: "localhost.evil.test" }],
    [
      "a host that ends with the name of the Mac",
      { Host: "evil-host.docker.internal" },
    ],
    ["another origin", { Host: "localhost:3000", Origin: "http://evil.test" }],
  ])("rejects %s", async (_case, headers) => {
    expect(await statusFor(headers)).toBe(403);
  });
});
