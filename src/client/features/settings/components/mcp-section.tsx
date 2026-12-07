import { useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { SettingRow } from "@/client/components/setting-row";
import { TextParts } from "@/client/components/text-parts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { useMcpClient } from "@/client/features/settings/hooks/use-mcp-client";
import {
  mcpClientEntries,
  mcpClientEntry,
  mcpEndpoint,
  parseMcpClientId,
} from "@/client/features/settings/lib/mcp-clients";

/**
 * 設定の画面の「MCP」の節。ほかのエージェントに、この入口を登録するための形を出す。
 *
 * 入口の URL は、この画面を開いている origin から作る。`bun start` と `bun dev` で、ポートが違うため。
 * エージェントは選択欄で1つ選ぶ。7つを縦に並べると、欲しい1つが埋もれるため。選んだものは、このブラウザに残す。
 */
export function McpSection() {
  const headingId = useId();
  const rowTitleId = useId();
  const { client, select } = useMcpClient();
  const url = mcpEndpoint(window.location.origin);
  const entry = mcpClientEntry(url, client);

  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        MCP
      </h2>
      <SettingRow
        labelId={rowTitleId}
        title="エージェントへの登録"
        description="ほかのエージェントが、作業項目の一覧を読み、足したり操作したりできる入口です。"
      >
        <div className="min-w-0">
          <Select
            value={client}
            onValueChange={(next) => select(parseMcpClientId(next))}
          >
            <SelectTrigger
              aria-labelledby={rowTitleId}
              className="w-full sm:w-60"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {mcpClientEntries(url).map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="pt-2 text-[13px] text-pretty text-muted-foreground">
            <TextParts parts={entry.where} />
          </p>
          {/* エージェントを替えたら、箱ごと作り直す。「コピーしました」の読み上げを、前のエージェントのまま残さないため。 */}
          <CopyableCode key={entry.id} code={entry.code} className="pt-2" />
        </div>
      </SettingRow>
    </section>
  );
}
