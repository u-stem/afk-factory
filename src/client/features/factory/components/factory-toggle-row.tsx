import { AnimatePresence, m } from "motion/react";
import type { ComponentType, ReactNode } from "react";

import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import {
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/client/components/ui/sidebar";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ICON_SPRING, tapMotion } from "@/client/lib/motion";

/**
 * サイドバーのフッターの、入切の行 1 つ。「自動進行」と「スリープの防止」が同じ形で使う。
 *
 * テーマの切替(`ThemeToggle`)と同じ形の行で、押すと起きること(`label`)を、アイコンと文字で出す。
 * 状態が替わると、アイコンが回りながら入れ替わる。最初の描画では動かさない。
 * 畳んだサイドバーでは、アイコンだけにして、同じ文をツールチップが伝える。
 * `children` は、行の下に続ける内容(状態の行)。
 *
 * `checked` は、アイコンを入れ替える合図にだけ使う。選択中の地(`isActive`)と `aria-pressed` は付けない。
 */
export function FactoryToggleRow({
  label,
  checked,
  icon: Icon,
  onPress,
  children,
}: {
  label: string;
  checked: boolean;
  icon: ComponentType<{ className?: string }>;
  onPress: () => void;
  children?: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenuItem>
      <SidebarTooltip content={label}>
        <SidebarMenuButton asChild>
          <m.button
            type="button"
            onClick={onPress}
            {...tapMotion(reduceMotion)}
          >
            <span className="relative grid size-4 shrink-0 place-items-center">
              <AnimatePresence initial={false}>
                <m.span
                  key={checked ? "on" : "off"}
                  className="absolute inset-0 grid place-items-center"
                  initial={{ opacity: 0, rotate: -90, scale: 0.4 }}
                  animate={{ opacity: 1, rotate: 0, scale: 1 }}
                  exit={{
                    opacity: 0,
                    // 動きを減らす設定では、回転と大きさが一瞬で変わって見えるので、不透明度だけで消す。
                    ...(reduceMotion ? {} : { rotate: 90, scale: 0.4 }),
                  }}
                  transition={ICON_SPRING}
                >
                  <Icon className="size-4" />
                </m.span>
              </AnimatePresence>
            </span>
            <SidebarLabel>{label}</SidebarLabel>
          </m.button>
        </SidebarMenuButton>
      </SidebarTooltip>
      {children}
    </SidebarMenuItem>
  );
}
