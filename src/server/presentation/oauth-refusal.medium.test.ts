import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Hono } from "hono";

import { accessKeyGuard } from "@/server/presentation/access-key-guard";
import { OAUTH_REFUSAL_ROUTES } from "@/server/presentation/oauth-refusal";

// MCP の公式の SDK のクライアントが、401 を受けて OAuth を始めようとしたときに、読める理由で終わることを確かめる。
// 画面の HTML を返す全部受けの代わりに、HTML を返す `/*` を置く。

const app = new Hono()
  .use(accessKeyGuard(() => false))
  .post("/mcp", (c) => c.json({}, 200));

let server: ReturnType<typeof Bun.serve> | undefined;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/mcp": (request: Request) => app.fetch(request),
      ...OAUTH_REFUSAL_ROUTES,
      "/*": () =>
        new Response("<!doctype html>", {
          headers: { "Content-Type": "text/html" },
        }),
    },
  });
});

afterAll(async () => {
  await server?.stop(true);
});

// OAuth を使うクライアントが持つ、認可の状態の置き場。何も持っていない状態にする。
const emptyAuthProvider = {
  redirectUrl: "http://127.0.0.1:1/callback",
  clientMetadata: { redirect_uris: ["http://127.0.0.1:1/callback"] },
  clientInformation: () => undefined,
  saveClientInformation: () => {},
  tokens: () => undefined,
  saveTokens: () => {},
  redirectToAuthorization: () => {},
  saveCodeVerifier: () => {},
  codeVerifier: () => "verifier",
};

async function connectError(): Promise<string> {
  const client = new Client({ name: "test", version: "0.0.0" });
  const url = new URL(`http://127.0.0.1:${server?.port}/mcp`);
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        authProvider: emptyAuthProvider,
      }),
    );
    return "connected";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("an MCP client that tries OAuth after the 401", () => {
  test("ends with the reason and the next step", async () => {
    expect(await connectError()).toBe(
      'Dynamic Client Registration rejected (HTTP 400): {"error":"invalid_request","error_description":"afk-factory does not use OAuth. Register this server again with the header `Authorization: Bearer <access key>`; the MCP page of the settings screen shows the exact form."}',
    );
  });

  test.each([
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
  ])("finds no authorization metadata at %s", async (path) => {
    const response = await fetch(`http://127.0.0.1:${server?.port}${path}`);

    expect(response.status).toBe(404);
  });
});
