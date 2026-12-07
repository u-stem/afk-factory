import {
  type McpClientId,
  parseMcpClientId,
} from "@/client/features/settings/lib/mcp-clients";

// localStorage を触るので、純粋な関数を置く lib/ ではなく、使うフックの隣に置く。

/** 選んだエージェントを、このブラウザに保存するキー。 */
export const MCP_CLIENT_STORAGE_KEY = "mcp-client";

/**
 * 前に選んだエージェントを、このブラウザの保存から読む。
 *
 * @returns 保存したエージェント。なければ、一覧から外れていれば、保存が読めなければ、既定のエージェント。
 */
export function readSavedMcpClient(): McpClientId {
  try {
    return parseMcpClientId(localStorage.getItem(MCP_CLIENT_STORAGE_KEY));
  } catch {
    // 保存が読めなければ(プライベートモードなど)、なかったものとして扱う。
    return parseMcpClientId(null);
  }
}

/**
 * 選んだエージェントを、このブラウザに保存する。
 *
 * @param id 選んだエージェント。
 */
export function saveMcpClient(id: McpClientId): void {
  try {
    localStorage.setItem(MCP_CLIENT_STORAGE_KEY, id);
  } catch {
    // 保存できなくても(容量の上限など)、今の画面には選んだものが出ているので、何もしない。
  }
}
