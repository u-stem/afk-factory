import { Link } from "@tanstack/react-router";
import { BotIcon, BotOffIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/client/components/ui/sidebar";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { AutoRun } from "@/client/features/factory/hooks/use-auto-run";
import {
  factoryStatusLine,
  type StatusLine,
} from "@/client/features/factory/lib/factory-status-line";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  HEIGHT_REVEAL,
  ICON_SPRING,
  SELECTION_FADE,
  SIDEBAR_LABEL_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";

const LINE_CLASS = "text-[13px] text-muted-foreground";

// 行が指す先があるときはリンクにする。
function StatusText({ line }: { line: StatusLine }) {
  const text = <Phrases text={line.text} />;
  if (line.link === null) return <span className={LINE_CLASS}>{text}</span>;
  const className = `${LINE_CLASS} rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50`;
  if (line.link.to === "/items/$id") {
    return (
      <Link to="/items/$id" params={{ id: line.link.id }} className={className}>
        {text}
      </Link>
    );
  }
  return (
    <Link to="/settings" className={className}>
      {text}
    </Link>
  );
}

/**
 * 状態の行。出入りは高さで動かし、文が替わるときは、新しい文が不透明度で現れる。
 *
 * 切れ目なく替わるよう、替わる前の文を残して薄くはしない(結果が出たら、前の表示を一度に置き換える)。
 * 畳んだサイドバーでは出さない。出入りは、サイドバーの幅の動きと同じ間に終わる。
 */
function StatusLineReveal({ line }: { line: StatusLine | null }) {
  return (
    <AnimatePresence initial={false}>
      {line !== null && (
        // はみ出しは切るが、切る縁を箱の 4px 外にする。リンクのフォーカスの輪(3px)が、箱の端で切れないため。
        <m.div
          className="overflow-clip [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          <m.p
            key={line.text}
            className="pr-2 pb-1 pl-8"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={SELECTION_FADE}
          >
            <StatusText line={line} />
          </m.p>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 入切の語。右端に置き、替わるときは、古い語が上へ抜け、新しい語が下から入る。
 *
 * 読み上げには `aria-pressed` が伝えるので、読み上げからは外す。
 * 畳んだサイドバーでは、項目の文字(`SidebarLabel`)と同じ動きで消える。
 */
function StateWord({
  checked,
  hidden,
  reduceMotion,
}: {
  checked: boolean;
  hidden: boolean;
  reduceMotion: boolean;
}) {
  const word = checked ? "入" : "切";
  return (
    <m.span
      aria-hidden="true"
      className="relative ml-auto grid justify-items-end text-xs text-muted-foreground tabular-nums"
      initial={false}
      animate={hidden ? { opacity: 0, x: -6 } : { opacity: 1, x: 0 }}
      transition={SIDEBAR_LABEL_TRANSITION}
    >
      {/* 古い語と新しい語を同じ場所に重ね、右端をそろえる。 */}
      <AnimatePresence initial={false}>
        <m.span
          key={word}
          className="col-start-1 row-start-1"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          // 動きを減らす設定では、位置が一瞬で変わって見えるので、不透明度だけで消す。
          exit={{ opacity: 0, ...(reduceMotion ? {} : { y: -6 }) }}
          transition={SELECTION_FADE}
        >
          {word}
        </m.span>
      </AnimatePresence>
    </m.span>
  );
}

/**
 * サイドバーのフッターの先頭に置く、「自動で進める」の入切の行と、ファクトリーの状態の1行。
 *
 * 入切の行は、テーマの切替と同じ形の1つの行で、広げたサイドバー、畳んだサイドバー、スマホの引き出しのどれでも同じ。
 * 状態は、アイコンと「入」「切」の語で伝え、色では伝えない。畳んだときは、ツールチップが伝える。
 * 状態の行は、畳んだサイドバーでは出さない。
 * ファクトリーを読めていなければ、何も出さない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param autoRun 「自動で進める」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function FactoryControls({
  factory,
  autoRun: { checked, setChecked },
}: {
  factory: Factory | null;
  autoRun: AutoRun;
}) {
  // 解除の時刻が今日かの判断に使う。時刻の表示は1分ごとに替える。
  const now = useMinuteClock(true);
  const { state, isMobile } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  if (factory === null) return null;
  const collapsed = state === "collapsed" && !isMobile;
  const line = collapsed ? null : factoryStatusLine(factory, new Date(now));
  const Icon = checked ? BotIcon : BotOffIcon;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={`自動で進める: ${checked ? "入" : "切"}`}>
          <SidebarMenuButton asChild>
            <m.button
              type="button"
              aria-pressed={checked}
              onClick={() => void setChecked(!checked)}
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
              <SidebarLabel>自動で進める</SidebarLabel>
              <StateWord
                checked={checked}
                hidden={collapsed}
                reduceMotion={reduceMotion}
              />
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
        {/* 畳んだときは、行を高さごと畳んで消す。要素を外さないのは、消える動きを動かすため。 */}
        <StatusLineReveal line={line} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
