import { z } from "zod";

/**
 * 作業項目、プロダクト、リポジトリの ID の形。どれも UUID である。
 *
 * API のパスと本文、MCP の入口のツールの入力、idleTimeout を外す要求の見分けが、同じ定義を使う。
 */
export const entityId = z.uuid();
