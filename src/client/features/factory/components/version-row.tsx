import { useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import { TextParts } from "@/client/components/text-parts";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { updateParts } from "@/client/features/factory/lib/update-text";
import { serverVersionText } from "@/shared/version-text";

/**
 * 設定の画面の「全般」のページの、いちばん下の「版」の行。動いているサーバーの版と、新しい版があるかの状態の文を出す。
 *
 * 版は、サイドバーの上端と同じ文字にする(`serverVersionText`)。分からないときは「不明」と出す。
 * 状態の文は、見張りが確かめた最後の結果である。確かめた時刻、手動の確認ボタン、ダイアログは置かない。
 * 更新は、利用者が端末で `afkctl update` を動かして行う。ここから更新は始めない。
 *
 * @param version 動いているサーバーの版。
 * @param update 新しい版の状態。
 */
export function VersionRow({
  version,
  update,
}: {
  version: Factory["version"];
  update: Factory["update"];
}) {
  const titleId = useId();
  const text = serverVersionText(version);

  return (
    <SettingRow labelId={titleId} title="版">
      <div className="min-w-0">
        <p className="text-sm tabular-nums">{text ?? "不明"}</p>
        <p className="mt-1 text-[13px] text-pretty text-muted-foreground">
          <TextParts parts={updateParts(update)} />
        </p>
      </div>
    </SettingRow>
  );
}
