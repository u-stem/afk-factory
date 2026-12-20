import type { ReactNode } from "react";

import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { useSidebar } from "@/client/components/ui/sidebar";

/**
 * サイドバーの開閉のどちらか一方の状態のときだけ出すツールチップ。`SidebarMenuButton` などを包んで使う。
 *
 * 既定では畳んだときだけ、右に出す。`visibleWhen="expanded"` では開いているときだけ、下に出す。
 * 右に出すと、本文の帯の左端の「戻る」を覆うため。
 * スマホの幅(引き出し)では出さない。
 * `SidebarMenuButton` の `tooltip` は使わない。出さない間も開いたまま `hidden` で隠すだけなので、開閉をまたいで開いたままになるため。
 * 出方は `QuietTooltip` に従う。
 */
export function SidebarTooltip({
  content,
  visibleWhen = "collapsed",
  children,
}: {
  content: ReactNode;
  visibleWhen?: "collapsed" | "expanded";
  children: ReactNode;
}) {
  const { state, isMobile } = useSidebar();
  return (
    <QuietTooltip
      content={content}
      enabled={state === visibleWhen && !isMobile}
      side={visibleWhen === "collapsed" ? "right" : "bottom"}
    >
      {children}
    </QuietTooltip>
  );
}
