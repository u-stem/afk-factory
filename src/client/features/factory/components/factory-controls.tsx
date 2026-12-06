import { Link } from "@tanstack/react-router";
import {
  BellIcon,
  BellOffIcon,
  BotIcon,
  BotOffIcon,
  MonitorIcon,
  MonitorOffIcon,
} from "lucide-react";
import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { SidebarMenu, useSidebar } from "@/client/components/ui/sidebar";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { FactoryToggleRow } from "@/client/features/factory/components/factory-toggle-row";
import type { FactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import {
  factoryStatusLine,
  type StatusLine,
} from "@/client/features/factory/lib/factory-status-line";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";

const LINE_CLASS = "text-[13px] text-muted-foreground";

// 行が指す先があるときはリンクにする。
function StatusText({ line }: { line: StatusLine }) {
  const text = <Phrases text={line.text} />;
  if (line.link === null) return <span className={LINE_CLASS}>{text}</span>;
  const className = `${LINE_CLASS} rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50`;
  return (
    <Link to={line.link.to} className={className}>
      {text}
    </Link>
  );
}

// 状態の行の箱。文が替わって行の数が変わったときも、高さを動かす(HeightReveal)。
// 文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる。
function StatusLineBox({ line }: { line: StatusLine }) {
  return (
    <HeightReveal>
      <StateSwap as="p" swapKey={line.text} className="pr-2 pb-1 pl-8">
        <StatusText line={line} />
      </StateSwap>
    </HeightReveal>
  );
}

/**
 * 状態の行。出入りは高さで動かし、文が替わるときは、新しい文が不透明度で現れる。
 *
 * 文が替わって行の数が変わるときも、高さを動かす。下のフッターの行を飛ばさないため。
 * 切れ目なく替わるよう、替わる前の文を残して薄くはしない(結果が出たら、前の表示を一度に置き換える)。
 * 畳んだサイドバーでは出さない。出入りは、サイドバーの幅の動きと同じ間に終わる。
 */
function StatusLineReveal({ line }: { line: StatusLine | null }) {
  return (
    <AnimatePresence initial={false}>
      {line !== null && <StatusLineBox key="status" line={line} />}
    </AnimatePresence>
  );
}

/**
 * サイドバーのフッターの先頭に置く、「自動進行」と「スリープの防止」と「通知」の入切の行と、ファクトリーの状態の1行。
 *
 * 入切の行は、テーマの切替と同じ形の1つの行で、広げたサイドバー、畳んだサイドバー、スマホの引き出しのどれでも同じ。
 * 行には、押すと起きること(「自動進行を始める」「自動進行を止める」など)を、アイコンと文字で出す。色では伝えない。
 * 畳んだときは、同じ文をツールチップが伝える。
 * 状態の行は、「自動進行」の行の下に置く。畳んだサイドバーでは出さない。「スリープの防止」の行は、その下に、「通知」の行は、さらにその下に置く。
 * 「通知」の行だけは、このブラウザの入切で、サーバーの設定ではない。通知の API がないブラウザでは、出さない。
 * ファクトリーを読めていなければ、何も出さない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param autoRun 「自動進行」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 * @param keepAwake 「スリープの防止」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 * @param notifications 「通知」の入切。アプリの枠が持ち、コマンドパレットと共有する。通知の API がないブラウザでは undefined。
 */
export function FactoryControls({
  factory,
  autoRun,
  keepAwake,
  notifications,
}: {
  factory: Factory | null;
  autoRun: FactorySwitch;
  keepAwake: FactorySwitch;
  notifications: NotificationsSwitch | undefined;
}) {
  // 解除の時刻が今日かの判断に使う。時刻の表示は1分ごとに替える。
  const now = useMinuteClock(true);
  const { state, isMobile } = useSidebar();
  if (factory === null) return null;
  const collapsed = state === "collapsed" && !isMobile;
  const line = collapsed ? null : factoryStatusLine(factory, new Date(now));
  // 行には、押すと起きることを出す。入のときは止めるための行になる。
  // 行どうしの間隔は、フッターの行どうしの間隔(gap-2)にそろえる。
  return (
    <SidebarMenu className="gap-2">
      <FactoryToggleRow
        label={autoRun.checked ? "自動進行を止める" : "自動進行を始める"}
        checked={autoRun.checked}
        icon={autoRun.checked ? BotOffIcon : BotIcon}
        onPress={() => void autoRun.setChecked(!autoRun.checked)}
      >
        {/* 畳んだときは、行を高さごと畳んで消す。要素を外さないのは、消える動きを動かすため。 */}
        <StatusLineReveal line={line} />
      </FactoryToggleRow>
      <FactoryToggleRow
        label={
          keepAwake.checked ? "スリープを有効にする" : "スリープを無効にする"
        }
        checked={keepAwake.checked}
        icon={keepAwake.checked ? MonitorOffIcon : MonitorIcon}
        onPress={() => void keepAwake.setChecked(!keepAwake.checked)}
      />
      {notifications !== undefined && (
        <FactoryToggleRow
          label={
            notifications.checked ? "通知を無効にする" : "通知を有効にする"
          }
          checked={notifications.checked}
          icon={notifications.checked ? BellOffIcon : BellIcon}
          onPress={() => void notifications.setChecked(!notifications.checked)}
        />
      )}
    </SidebarMenu>
  );
}
