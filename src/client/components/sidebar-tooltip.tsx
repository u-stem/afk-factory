import type { ReactNode } from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { preventTooltipOpen } from "@/client/lib/tab-focus-watch";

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
 * 開閉の状態は Radix に持たせる(`open` を渡さない)。
 * 外から `open` を渡して出さない間だけ false にすると、Radix が中で開いたことは Provider に伝わるのに、閉じたことは伝わらない。
 * すると Provider が「すぐ出す」状態のまま戻らず、どのツールチップも待たずに出てしまうため。
 * 渡した値と食い違ったまま閉じる知らせが捨てられ、2つが開いたまま残ることもあるため。
 * 出さない状態の間は、引き金のマウスの移動とフォーカスを Radix に届けず、開かせない(`preventTooltipOpen`)。
 * 出さない状態の間は、中身も描かない。開閉の最中に位置の追従(floating-ui)が ResizeObserver の通知の中で監視を作り直し、
 * ブラウザが "ResizeObserver loop" のエラーを出すため。
 * 出ているときに開閉しても、中身を描かなくなるので見えなくなる。Radix の中では開いたままで、マウスが離れると閉じる。
 * マウスを動かさずに、もう一度開閉して出す状態に戻ると、また見える。そのマウスは、まだその項目に乗っているため。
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

  return (
    <Tooltip {...QUIET_TOOLTIP}>
      <TooltipTrigger
        asChild
        onPointerMove={(event) => preventTooltipOpen(event, enabled, "pointer")}
        onFocus={(event) => preventTooltipOpen(event, enabled, "focus")}
      >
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
