import { BotIcon, BotOffIcon } from "lucide-react";

import { SidebarMenu } from "@/client/components/ui/sidebar";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { FactoryToggleRow } from "@/client/features/factory/components/factory-toggle-row";
import type { FactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";

/**
 * サイドバーのフッターの先頭に置く、「自動進行」の入切の行。
 *
 * 入切の行は、テーマの切替と同じ形の1つの行で、広げたサイドバー、畳んだサイドバー、スマホの引き出しのどれでも同じ。
 * 行には、押すと起きること(「自動進行を始める」「自動進行を止める」など)を、アイコンと文字で出す。色では伝えない。
 * 畳んだときは、同じ文をツールチップが伝える。
 * ファクトリーの状態の知らせは、ここではなく、本文の上端に置く(`FactoryNotice`)。
 * ファクトリーを読めていなければ、何も出さない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param autoRun 「自動進行」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function FactoryControls({
  factory,
  autoRun,
}: {
  factory: Factory | null;
  autoRun: FactorySwitch;
}) {
  if (factory === null) return null;
  // 行には、押すと起きることを出す。入のときは止めるための行になる。
  // 行どうしの間隔は、フッターの行どうしの間隔(gap-2)にそろえる。
  return (
    <SidebarMenu className="gap-2">
      <FactoryToggleRow
        label={autoRun.checked ? "自動進行を止める" : "自動進行を始める"}
        checked={autoRun.checked}
        icon={autoRun.checked ? BotOffIcon : BotIcon}
        onPress={() => void autoRun.setChecked(!autoRun.checked)}
      />
    </SidebarMenu>
  );
}
