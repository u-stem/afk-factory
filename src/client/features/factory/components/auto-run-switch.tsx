import { BotIcon, BotOffIcon } from "lucide-react";
import { m } from "motion/react";

import {
  SidebarLabel,
  SidebarTrailing,
} from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { SwapIcon } from "@/client/components/swap-icon";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/client/components/ui/sidebar";
import { SwitchIndicator } from "@/client/components/ui/switch";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { FactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { tapMotion } from "@/client/lib/motion";

/**
 * サイドバーのフッターの先頭に置く、「自動進行」の入切の行。
 *
 * 行は、アイコン、名前(「自動進行」)、右端のスイッチの順に並ぶ。行全体が `role="switch"` のボタンで、どこを押しても入切が替わる。
 * 入切は、スイッチの位置と、アイコン(入はロボット、切は斜線の入ったロボット)で伝える。色だけでは伝えない。
 * アイコンは、状態が替わると、テーマの切替と同じ動きで回りながら入れ替わる。最初の描画では動かさない。
 * 畳んだサイドバーでは、スイッチが消え、アイコンだけが残る。名前と状態は、ツールチップが伝える。
 * 広げたサイドバーと、スマホの引き出しでは、同じ行を使う。
 * ファクトリーの状態の知らせは、ここではなく、本文の上端に置く(`FactoryNotice`)。
 * ファクトリーを読めていなければ、何も出さない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param autoRun 「自動進行」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function AutoRunSwitch({
  factory,
  autoRun,
}: {
  factory: Factory | null;
  autoRun: FactorySwitch;
}) {
  const reduceMotion = usePrefersReducedMotion();
  if (factory === null) return null;
  const Icon = autoRun.checked ? BotIcon : BotOffIcon;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={`自動進行: ${autoRun.checked ? "入" : "切"}`}>
          <SidebarMenuButton asChild>
            <m.button
              type="button"
              role="switch"
              aria-checked={autoRun.checked}
              onClick={() => void autoRun.setChecked(!autoRun.checked)}
              {...tapMotion(reduceMotion)}
            >
              <SwapIcon swapKey={autoRun.checked ? "on" : "off"} icon={Icon} />
              <SidebarLabel>自動進行</SidebarLabel>
              <SidebarTrailing>
                {/* 切の溝は、サイドバーの地から見分けられる濃さにする。切は、見落とすと着手が何も起きない状態であるため。 */}
                <SwitchIndicator
                  checked={autoRun.checked}
                  size="sm"
                  className="data-[state=unchecked]:bg-muted-foreground/40 dark:data-[state=unchecked]:bg-muted-foreground/50"
                />
              </SidebarTrailing>
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
