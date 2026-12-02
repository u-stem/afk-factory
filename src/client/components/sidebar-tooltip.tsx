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
const QUIET_TOOLTIP = {
  delayDuration: 1000,
  disableHoverableContent: true,
} as const;

/**
 * サイドバーまわりのツールチップの中身に付けるクラス。
 *
 * 中身はマウスの操作を受けない。出てくるときの動き(上から滑り込む)で矢印がボタンの端に重なり、
 * それが「ボタンから離れた」と判定されて、閉じては開くちらつきになっていたため。
 */
const QUIET_TOOLTIP_CONTENT = "pointer-events-none";

/**
 * サイドバーの開閉のどちらか一方の状態のときだけ出すツールチップ。`SidebarMenuButton` などを包んで使う。
 *
 * 既定では畳んだときだけ、右に出す。`visibleWhen="expanded"` では開いているときだけ、下に出す。
 * 右に出すと、本文の帯の左端の「戻る」を覆うため。
 * スマホの幅(引き出し)では出さない。
 *
 * 部品の `tooltip` は、出さない間も開いたまま `hidden` で隠すだけになっている。
 * そのため、ツールチップが開いた状態で開閉すると、幅が変わる最中に位置の追従(floating-ui)が
 * ResizeObserver の通知の中で監視を作り直し、ブラウザが "ResizeObserver loop" のエラーを出す。
 * ここでは、出さない状態の間は中身を描かず、開閉をまたいで開いたままにしない。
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
  const enabled = state === visibleWhen && !isMobile;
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
          side={visibleWhen === "collapsed" ? "right" : "bottom"}
          align="center"
          className={QUIET_TOOLTIP_CONTENT}
        >
          {content}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
