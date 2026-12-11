/**
 * エージェントに渡す、GitHub を読む MCP サーバーの名前。
 *
 * エージェントからは、道具が `mcp__afk-github__<道具の名前>` として見える。
 * 本体が予約し、プロダクトの拡張とリポジトリの拡張は、同じ名前のサーバーを持てない。
 */
export const AGENT_GITHUB_SERVER_NAME = "afk-github";

/** GitHub を読む MCP の入口のパス。利用者の別の Claude が使う入口(`/mcp`)とは別にする。 */
export const AGENT_GITHUB_PATH = "/agent-mcp";

/**
 * GitHub を読む MCP サーバーが持つ道具の名前の一覧。
 *
 * エージェントからは `mcp__afk-github__<道具の名前>` として見える(`agentGithubToolName`)。
 * 読んだ場所の確かめが、この名前の呼び出しを、ファイルを読まない道具として受け入れる。一覧にない名前の呼び出しは、確かめられないものとして数える。
 */
export const AGENT_GITHUB_TOOLS = [
  "list_pull_requests",
  "get_pull_request",
  "get_pull_request_diff",
  "list_issues",
  "get_issue",
] as const;

/**
 * GitHub を読む道具の、エージェントから見える名前を返す。
 *
 * @param tool `AGENT_GITHUB_TOOLS` の名前。
 */
export function agentGithubToolName(
  tool: (typeof AGENT_GITHUB_TOOLS)[number],
): string {
  return `mcp__${AGENT_GITHUB_SERVER_NAME}__${tool}`;
}
