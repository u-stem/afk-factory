import {
  AGENT_GITHUB_PATH,
  AGENT_GITHUB_SERVER_NAME,
} from "@/server/domain/agent-github";

/**
 * 本体が実行ごとに渡す MCP サーバーの設定を作る。
 *
 * 作るのは、作業するリポジトリの GitHub を読むサーバーの1つである。
 * 接続の値は、URL ではなくヘッダーに入れる。URL は、エージェントのログや誤りの文に出やすいため。
 *
 * @param origin このサーバーの入口。`http://127.0.0.1:23500` のように、末尾の `/` を付けない。
 * @param token その実行の接続の値。入口は、この値から、読むリポジトリを決める。
 * @returns `mcp.json` の `mcpServers` に足す、名前ごとの設定。
 */
export function factoryMcpServers(
  origin: string,
  token: string,
): Readonly<Record<string, unknown>> {
  return {
    [AGENT_GITHUB_SERVER_NAME]: {
      type: "http",
      url: `${origin}${AGENT_GITHUB_PATH}`,
      headers: { Authorization: `Bearer ${token}` },
    },
  };
}
