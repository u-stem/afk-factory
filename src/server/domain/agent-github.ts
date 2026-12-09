/**
 * エージェントに渡す、GitHub を読む MCP サーバーの名前。
 *
 * エージェントからは、道具が `mcp__afk-github__<道具の名前>` として見える。
 * 本体が予約し、プロダクトの拡張とリポジトリの拡張は、同じ名前のサーバーを持てない。
 */
export const AGENT_GITHUB_SERVER_NAME = "afk-github";

/** GitHub を読む MCP の入口のパス。利用者の別の Claude が使う入口(`/mcp`)とは別にする。 */
export const AGENT_GITHUB_PATH = "/agent-mcp";
