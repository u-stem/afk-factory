import { type ReactNode, useState } from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { preventTooltipUnlessTab } from "@/client/lib/tab-focus-watch";

/**
 * サイドバーまわりのツールチップの出方。
 *
 * マウスが通り過ぎただけでは出さず、少し止まってから出す。
 * Tab でフォーカスが移ったときだけ、すぐ出す。スクリプトがフォーカスを戻しただけ(ダイアログを閉じたときなど)では出さない。
 * 1 つ出たあとは、Provider の既定(0.3 秒)の間なら隣へ動かすとすぐ出る。
 * ツールチップの上へマウスを動かしたら閉じて、隣のボタンを覆わないようにする。
 */
export const QUIET_TOOLTIP = {
  delayDuration: 500,
  disableHoverableContent: true,
} as const;

/**
 * サイドバーまわりのツールチップの中身に付けるクラス。
 *
 * 中身はマウスの操作を受けない。出てくるときの動き(上から滑り込む)で矢印がボタンの端に重なり、
 * それが「ボタンから離れた」と判定されて、閉じては開くちらつきになっていたため。
 */
export const QUIET_TOOLTIP_CONTENT = "pointer-events-none";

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
    <Tooltip {...QUIET_TOOLTIP} open={enabled && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild onFocus={preventTooltipUnlessTab}>
        {children}
      </TooltipTrigger>
      {enabled && (
        <TooltipContent
          side="right"
          align="center"
          className={QUIET_TOOLTIP_CONTENT}
        >
          {content}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
