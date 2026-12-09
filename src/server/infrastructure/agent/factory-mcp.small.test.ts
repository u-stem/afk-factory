import { expect, test } from "bun:test";

import { factoryMcpServers } from "@/server/infrastructure/agent/factory-mcp";

test("本体の MCP サーバーは、入口の URL と、接続の値のヘッダーを持つ", () => {
  const servers = factoryMcpServers("http://127.0.0.1:23500", "token-1");

  expect(servers).toEqual({
    "afk-github": expect.objectContaining({
      url: "http://127.0.0.1:23500/agent-mcp",
      headers: { Authorization: "Bearer token-1" },
    }),
  });
});
