// 道具を1つも持たない、つながるだけの MCP サーバー。どこで動いたかの確かめに使う。

import { z } from "zod";

const requestSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.object({ protocolVersion: z.string().optional() }).optional(),
});

for await (const line of console) {
  const { id, method, params } = requestSchema.parse(JSON.parse(line));
  if (id === undefined) continue;
  const result =
    method === "initialize"
      ? {
          protocolVersion: params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "probe", version: "1" },
        }
      : { tools: [] };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
}
