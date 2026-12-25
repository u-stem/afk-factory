import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { TextParts } from "@/client/components/text-parts";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { UpdateDisplay } from "@/client/features/factory/lib/update-text";
import { serverVersionText } from "@/shared/version-text";

/**
 * 設定の画面の「全般」のページの「版」の行。動いているサーバーの版と、新しい版の状態の文と、その操作を出す。
 *
 * 版は、サイドバーの上端と同じ文字にする(`serverVersionText`)。分からないときは「不明」と出す。
 * 状態の文は、見張りが確かめた最後の結果と、画面から始めた更新の進み具合である。確かめた時刻、手動の確認ボタン、ダイアログは置かない。
 * 状態の文は読み上げの領域(`role="status"`)にする。押した後に替わる文を、読み上げるため。
 * 理由があれば、文の次の行に出す。自動で始める次の版の文があれば、その次の行に出す。
 *
 * 操作(`action`)は、文の下に置く。操作の置き場(`display.slot`)は、操作がない間も高さを取る。
 * 更新を始める、待つ、更新中、失敗の間で、操作が出入りしても、行の高さが跳ねないため。
 * 操作の動きは、呼ぶ側が決める(`UpdateVersionRow`)。
 *
 * @param version 動いているサーバーの版。
 * @param display 状態の文と、理由と、操作の置き場(`describeUpdate`)。
 * @param action 文の下に置く操作。置かなければ null。
 */
export function VersionRow({
  version,
  display,
  action,
}: {
  version: Factory["version"];
  display: UpdateDisplay;
  action: ReactNode;
}) {
  const titleId = useId();
  const text = serverVersionText(version);

  return (
    <SettingRow labelId={titleId} title="版">
      <div className="min-w-0">
        <p className="text-sm tabular-nums">{text ?? "不明"}</p>
        <p
          role="status"
          className="mt-1 text-[13px] text-pretty text-muted-foreground"
        >
          <TextParts parts={display.parts} />
          {display.reason !== null && (
            <span className="mt-1 block">
              <Phrases text={display.reason} />
            </span>
          )}
          {display.next !== null && (
            <span className="mt-1 block">
              <Phrases text={display.next} />
            </span>
          )}
        </p>
        {display.slot && <div className="mt-3 h-8">{action}</div>}
      </div>
    </SettingRow>
  );
}
