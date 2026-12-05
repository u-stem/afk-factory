import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { tooltipGate } from "@/client/lib/tooltip-open";
import { preventTooltipOpen } from "@/client/lib/tooltip-open-guard";
import { createTooltipSkip } from "@/client/lib/tooltip-skip";

// マウスが通り過ぎただけでは出さず、少し止まってから出すまでの時間(ミリ秒)。
const QUIET_DELAY_MS = 1000;

// 最後の1つが隠れてから、隣のツールチップを待たずに出してよい時間(ミリ秒)。Radix の Provider の既定と同じ値にする。
const SKIP_DELAY_MS = 300;

// 1つ出たあとに隣へ動かしたとき、待たずに出すかを、サイドバーのツールチップの間で共有する。
// Radix の Provider の同じ仕組み(`skipDelayDuration`)は使わない。開いたまま外れると、閉じたことを Provider に知らせず、
// 「すぐ出す」状態から戻らないため。ツールチップごとに `skipDelayDuration={0}` の Provider で包み、止める。
const tooltipSkip = createTooltipSkip((callback) => {
  const timer = setTimeout(callback, SKIP_DELAY_MS);
  return () => clearTimeout(timer);
});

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
 * `SidebarMenuButton` の `tooltip` は使わない。出さない間も開いたまま `hidden` で隠すだけなので、開閉をまたいで開いたままになるため。
 *
 * 出方の決まりは docs/ui/principles.md の「ツールチップ」にある。
 * マウスが少し止まってから出す。Tab でフォーカスが移ったときは、すぐ出す。マウスが乗ったら閉じて、隣のボタンを覆わない。
 * 1つ出たあとに隣へ動かしたときは、待たずに出す(`tooltipSkip`)。
 *
 * 開閉の状態は Radix に持たせる(`open` を渡さない)。
 * 外から `open` を渡して出さない間だけ false にすると、閉じる知らせが捨てられ、2つが開いたまま残ることがあるため。
 * 出さない状態の間は、引き金のマウスの移動とフォーカスを Radix に届けず、開かせない(`preventTooltipOpen`)。
 * 出さない状態の間は、中身も描かない。開閉の最中に位置の追従(floating-ui)が ResizeObserver の通知の中で監視を作り直し、
 * ブラウザが "ResizeObserver loop" のエラーを出すため。
 * 出す状態に変わった後も、引き金に新しいマウスの移動かフォーカスが来るまでは、中身を描かない(`tooltipGate`)。
 * Radix の中で開いたものは、マウスが離れるか、フォーカスが外れると閉じる。
 * 開閉で出す状態に戻ったときに Radix の中で開いたままのもの(フォーカスが残っていたときなど)は、最初のマウスの移動で、待たずに現れる。
 * 開閉で隠れたものは、待たずに出す間を始めない(`startWindow: false`)。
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
  const id = useId();
  const skipping = useSyncExternalStore(
    tooltipSkip.subscribe,
    tooltipSkip.skips,
  );
  // Radix の中で開いているか。待たずに出すかを数えるためだけに、Radix の知らせを写す。
  const [open, setOpen] = useState(false);
  // 出す状態に変わってから、引き金に、開かせてよいマウスの移動かフォーカスが来たか。
  const [armed, setArmed] = useState(false);
  const [wasEnabled, setWasEnabled] = useState(enabled);
  const gate = tooltipGate({ enabled, wasEnabled, armed, open });
  // 開閉したら、新しい移動かフォーカスを待ち直す。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    setArmed(gate.armed);
  }
  // 隠れたときに、出す状態のままだったか。数から外す後片付けは描画の後に動くので、その描画の値を ref で渡す。
  const enabledNow = useRef(enabled);
  useLayoutEffect(() => {
    enabledNow.current = enabled;
  });

  // 見えている間だけ、待たずに出すかの数に入れる。隠れたとき(閉じた、出さない状態になった、外れた)に数から外す。
  // 外れたときも外すので、開いたまま外れても、「すぐ出す」状態のまま残らない。
  // 出さない状態になって隠れたときだけ、待たずに出す間を始めない。
  useEffect(() => {
    if (!gate.shown) return;
    tooltipSkip.shown(id);
    return () => tooltipSkip.hidden(id, { startWindow: enabledNow.current });
  }, [gate.shown, id]);

  const arm = (
    event: { preventDefault(): void },
    cause: "pointer" | "focus",
  ) => {
    if (!preventTooltipOpen(event, enabled, cause)) setArmed(true);
  };

  return (
    <TooltipProvider skipDelayDuration={0}>
      <Tooltip
        delayDuration={skipping ? 0 : QUIET_DELAY_MS}
        disableHoverableContent
        onOpenChange={setOpen}
      >
        <TooltipTrigger
          asChild
          onPointerMove={(event) => arm(event, "pointer")}
          onFocus={(event) => arm(event, "focus")}
        >
          {children}
        </TooltipTrigger>
        {gate.rendersContent && (
          <TooltipContent
            side={visibleWhen === "collapsed" ? "right" : "bottom"}
            align="center"
            className={QUIET_TOOLTIP_CONTENT}
          >
            {content}
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  );
}
