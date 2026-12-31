import { RefreshCwIcon } from "lucide-react";
import { m } from "motion/react";
import { useId } from "react";

import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { Button } from "@/client/components/ui/button";
import type { GithubSync } from "@/client/features/factory/hooks/use-github-sync";
import { githubSyncTooltip } from "@/client/features/factory/lib/github-sync";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * タスクの全体の一覧の上の帯に置く「同期」。ラベルを付けた Issue と PR を、次の間隔を待たずに読む。
 *
 * 押してから読み終えるまで、アイコンを回し、押せない見た目(`aria-disabled`)にする。動きを減らす設定では回さない。
 * フォーカスは受けたままにし、ツールチップと読み上げの説明で「同期しています」を伝える。押しても、`sync.sync` が何もしない。
 * ツールチップに、最後の同期の相対時刻を出す。読めなかったものがあれば、アイコンの右上に注意の点を付け、ツールチップに、どこが、なぜ読めなかったかを添える。
 * スマホの幅では、一覧を引いて同期する(`GithubSyncPull`)ので、読めなかったものがあるときだけ見せる。見せないときも、読み上げとキーボードでは押せる。
 * 出すかは、呼ぶ側が `sync.available` で決める。
 */
export function GithubSyncButton({ sync }: { sync: GithubSync }) {
  const reduceMotion = usePrefersReducedMotion();
  // 相対時刻を、1分ごとに書き直す。
  const now = useMinuteClock(true);
  const statusId = useId();
  const failed = (sync.summary?.failures.length ?? 0) > 0;
  const lines =
    sync.summary === undefined
      ? []
      : githubSyncTooltip(sync.summary, sync.syncing, now);
  return (
    <QuietTooltip
      enabled={lines.length > 0}
      side="bottom"
      content={lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    >
      {/* スマホの幅では、帯のほかのボタンと同じく、丸い面にアイコンだけを置く。名前は sr-only の文字で保ち、aria-label は重ねない。 */}
      {/* アイコンを点と一緒に包むので、アイコンだけのときの余白(`has-[>svg]`)が効かない。同じ余白を直に付ける。 */}
      <Button
        asChild
        variant="ghost"
        size="sm"
        className={cn(
          "px-2.5 text-note",
          ROUND_ON_PHONE,
          // キーボードで選んだときは、どこにいるかが分かるように見せる。
          !failed && "max-md:not-focus-visible:sr-only",
          // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
          "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent",
          MOTION_BUTTON_TRANSITION,
        )}
      >
        <m.button
          type="button"
          aria-disabled={sync.syncing || undefined}
          // ツールチップの文を、読み上げの説明にも結ぶ。ツールチップはマウスとフォーカスでしか出ないため。
          aria-describedby={statusId}
          onClick={sync.sync}
          {...(sync.syncing ? {} : tapMotion(reduceMotion))}
        >
          <span className="relative inline-flex">
            <RefreshCwIcon
              className={cn(
                "size-3.5 text-muted-foreground max-md:size-5 max-md:text-foreground",
                sync.syncing && !reduceMotion && "animate-spin",
              )}
            />
            {failed && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-destructive ring-2 ring-background"
              />
            )}
          </span>
          <span className="max-md:sr-only">同期</span>
          <span id={statusId} hidden>
            {lines.join(" ")}
          </span>
        </m.button>
      </Button>
    </QuietTooltip>
  );
}
