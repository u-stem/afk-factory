import { useCallback, useState } from "react";

import {
  readSavedMcpClient,
  saveMcpClient,
} from "@/client/features/settings/hooks/mcp-client-storage";
import type { McpClientId } from "@/client/features/settings/lib/mcp-clients";

/**
 * MCP の登録の形を見るエージェントの選びを持つ。選んだものは、このブラウザに残す。
 *
 * @returns 今のエージェント `client` と、選んで保存する `select`。`select` は、描画をまたいでも同じものを返す。
 */
export function useMcpClient() {
  const [client, setClient] = useState(readSavedMcpClient);
  const select = useCallback((next: McpClientId) => {
    setClient(next);
    saveMcpClient(next);
  }, []);
  return { client, select };
}
