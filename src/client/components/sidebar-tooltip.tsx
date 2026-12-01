import { type ReactNode, useState } from "react";
import { useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";

/**
 * サイドバーを畳んだときだけ出すツールチップ。`SidebarMenuButton` を包んで使う。
 *
 * 部品の `tooltip` は、広げている間も開いたまま `hidden` で隠すだけになっている。
 * そのため、ツールチップが開いた状態で開閉すると、幅が変わる最中に位置の追従(floating-ui)が
 * ResizeObserver の通知の中で監視を作り直し、ブラウザが "ResizeObserver loop" のエラーを出す。
 * ここでは、広げている間は中身を描かず、開閉をまたいで開いたままにしない。
 */
export function SidebarTooltip({
  content,
  children,
}: {
  content: ReactNode;
  children: ReactNode;
}) {
  const { state, isMobile } = useSidebar();
  const enabled = state === "collapsed" && !isMobile;
  const [open, setOpen] = useState(false);
  const [wasEnabled, setWasEnabled] = useState(enabled);

  // 開閉したら閉じる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    setOpen(false);
  }

  return (
    <Tooltip open={enabled && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {enabled && (
        <TooltipContent side="right" align="center">
          {content}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
