import type { InitEvent } from "@/server/domain/extension";

/** AFK アシスタントに渡す MCP サーバーの名前。エージェントからは、道具が `mcp__afk-assistant__<道具>` として見える。 */
export const ASSISTANT_SERVER_NAME = "afk-assistant";

/** AFK アシスタントの道具の入口のパス。利用者の側の入口(`/mcp`)とも、実行の中のエージェントの入口(`/agent-mcp`)とも別である。 */
export const ASSISTANT_MCP_PATH = "/assistant-mcp";

/** AFK アシスタントに渡す道具のすべて。どれも読むだけである。 */
export const ASSISTANT_TOOLS = [
  "search_docs",
  "read_doc",
  "read_work_item",
] as const;

export type AssistantTool = (typeof ASSISTANT_TOOLS)[number];

/** 起動の権限のモード。許した道具のほかは、尋ねずに断る。 */
export const ASSISTANT_PERMISSION_MODE = "dontAsk";

/**
 * エージェントから見える、道具の名前。
 *
 * @param tool 道具。
 */
export function assistantToolName(tool: AssistantTool): string {
  return `mcp__${ASSISTANT_SERVER_NAME}__${tool}`;
}

/**
 * エージェントから見える名前から、道具を引く。
 *
 * @param name エージェントが呼んだ道具の名前。
 * @returns 道具。渡していない名前なら undefined。
 */
export function assistantToolOf(name: string): AssistantTool | undefined {
  return ASSISTANT_TOOLS.find((tool) => assistantToolName(tool) === name);
}

function isSameSet(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  const names = new Set(actual);
  return (
    names.size === expected.length && expected.every((name) => names.has(name))
  );
}

// Claude Code が自分で足す plugin の名前の頭(`domain/extension.ts` の突き合わせと同じ)。
const BUILT_IN_PLUGIN_PREFIX = "cc-plugin-";

/**
 * 起動した claude が、渡したつもりの道具だけを持つかを答える。
 *
 * 道具、MCP サーバー、権限のモードは、過不足なく同じでなければならない。plugin は、Claude Code が自分で足すもののほかは、1つもあってはならない。
 * 違えば、利用者の設定か、版の変化で、ほかの道具が入ったおそれがある。起動を止めるために使う。
 *
 * @param init エージェントが報告した起動時の状態。
 */
export function hasOnlyAssistantTools(init: InitEvent): boolean {
  return (
    isSameSet(init.tools, ASSISTANT_TOOLS.map(assistantToolName)) &&
    isSameSet(init.mcpServers, [ASSISTANT_SERVER_NAME]) &&
    init.plugins.every((name) => name.startsWith(BUILT_IN_PLUGIN_PREFIX)) &&
    init.permissionMode === ASSISTANT_PERMISSION_MODE
  );
}
