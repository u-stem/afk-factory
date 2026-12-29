import type { Factory } from "@/client/features/factory/api/factory-api";
import { CountLimitRow } from "@/client/features/factory/components/count-limit-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";

/**
 * 設定の画面の「MCP」のページの、「MCP から足せる数」の行。
 *
 * ページの本文(`McpSettings`)は、ファクトリーの状態を読まない別の機能なので、app がこの行を下に並べる。
 * `factory` を一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。登録の行は、そのまま使える。
 */
export function McpOpenItemLimitRow({ factory }: { factory: Factory | null }) {
  return factory === null ? (
    <div className="border-t border-border px-4 py-3.5">
      <SettingsLoadFailed message="MCP から足せる数を読めませんでした。" />
    </div>
  ) : (
    <CountLimitRow
      field="mcpOpenItemLimit"
      description="この入口から足した終わっていないタスクがこの数に達したら、減るまで足せません。"
      factory={factory}
    />
  );
}
