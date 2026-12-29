import { useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { SettingGroup } from "@/client/components/setting-group";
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
  MASKED_ACCESS_KEY,
  mcpClientEntries,
  mcpClientEntry,
  mcpEndpoint,
  MISSING_ACCESS_KEY,
  parseMcpClientId,
} from "@/client/features/settings/lib/mcp-clients";
import { accessKeyStore } from "@/client/lib/access-key";
import { plain } from "@/client/lib/text-parts";

const MASKED_NOTE = plain("アクセスキーは伏せています。コピーすると入ります。");

/**
 * 設定の画面の「MCP」のページの本文。「エージェントへの登録」の行を置く。ほかのエージェントに、この入口を登録するための形を出す。
 *
 * 入口の URL は、この画面を開いている origin から作る。`bun start` と `bun dev` で、ポートが違うため。
 * エージェントは選択欄で1つ選ぶ。7つを縦に並べると、欲しい1つが埋もれるため。選んだものは、このブラウザに残す。
 * 形のアクセスキーは伏せて見せ、「コピー」は本物の鍵の入った形を写す。画面を人に見せても、鍵が読まれないためである。
 */
export function McpSettings() {
  const rowTitleId = useId();
  const { client, select } = useMcpClient();
  const url = mcpEndpoint(window.location.origin);
  const entry = mcpClientEntry(url, client, MASKED_ACCESS_KEY);
  const copyable = mcpClientEntry(
    url,
    client,
    accessKeyStore.read() ?? MISSING_ACCESS_KEY,
  );

  return (
    <SettingGroup>
      <SettingRow
        labelId={rowTitleId}
        title="エージェントへの登録"
        description="ほかのエージェントがタスクの一覧を読み、足したり操作したりできる入口です。"
        layout="stack"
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
              {mcpClientEntries(url, MASKED_ACCESS_KEY).map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="pt-2 text-note text-pretty text-muted-foreground">
            <TextParts parts={entry.where} />
          </p>
          {/* エージェントを替えたら、箱ごと作り直す。「コピーしました」の読み上げを、前のエージェントのまま残さないため。 */}
          <CopyableCode
            key={entry.id}
            code={entry.code}
            copyText={copyable.code}
            className="pt-2"
          />
          <p className="pt-2 text-note text-pretty text-muted-foreground">
            <TextParts parts={[MASKED_NOTE, ...entry.replace]} />
          </p>
        </div>
      </SettingRow>
    </SettingGroup>
  );
}
