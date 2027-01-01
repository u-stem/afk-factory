import { type ReactNode, useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import { TextParts } from "@/client/components/text-parts";
import { WrappedText } from "@/client/components/wrapped-text";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { UpdateDisplay } from "@/client/features/factory/lib/update-text";
import { serverVersionText } from "@/shared/version-text";

/**
 * 設定の画面の「全般」のページの「バージョン」の行。動いているサーバーの版と、新しい版の状態の文と、その操作を出す。
 *
 * 版は、サイドバーの上端と同じ文字にする(`serverVersionText`)。分からないときは「不明」と出す。
 * 状態の文は、見張りが確かめた最後の結果と、画面から始めた更新の進み具合である。確かめた時刻、手動の確認ボタン、ダイアログは置かない。
 * 状態の文は読み上げの領域(`role="status"`)にする。押した後に替わる文を、読み上げるため。
 * 理由があれば、文の次の行に出す。自動で始める次の版の文があれば、その次の行に出す。
 *
 * 操作(`action`)は、行の右端に置く。版と状態の文の2行より低いので、操作が出入りしても、行の高さは変わらない。
 * 操作の動きは、呼ぶ側が決める(`UpdateGroup`)。
 *
 * @param version 動いているサーバーの版。
 * @param display 状態の文と、理由(`describeUpdate`)。
 * @param action 右端に置く操作。置かなければ null。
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
    <SettingRow
      labelId={titleId}
      title="バージョン"
      layout="inline"
      note={
        <>
          <p className="text-foreground">{text ?? "不明"}</p>
          <p role="status">
            <TextParts parts={display.parts} />
            {display.reason !== null && (
              <span className="mt-1 block">
                <WrappedText text={display.reason} />
              </span>
            )}
            {display.next !== null && (
              <span className="mt-1 block">
                <WrappedText text={display.next} />
              </span>
            )}
          </p>
        </>
      }
    >
      {action}
    </SettingRow>
  );
}
