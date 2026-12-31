import { RefreshCwIcon } from "lucide-react";
import { m, useTransform } from "motion/react";
import { useRef } from "react";

import type { GithubSync } from "@/client/features/factory/hooks/use-github-sync";
import { useSyncPull } from "@/client/features/factory/hooks/use-sync-pull";
import { githubSyncPullText } from "@/client/features/factory/lib/github-sync";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { SYNC_PULL_HEIGHT } from "@/client/lib/pull-to-sync";
import { cn } from "@/client/lib/utils";

/**
 * スマホの幅で、一覧の先頭を下へ引くと、見出しの上に開く所。引くと最後の同期の時刻が見え、十分に引いて離すと同期する。
 *
 * 上の帯の「同期」と同じ操作なので、読み上げには出さない。読み上げの利用者は、見えない間も残してあるボタンで頼み、様子もボタンの説明で聞く。
 * 出すかは、呼ぶ側が `sync.available` で決める。
 */
export function GithubSyncPull({ sync }: { sync: GithubSync }) {
  const area = useRef<HTMLDivElement>(null);
  const reduceMotion = usePrefersReducedMotion();
  const { height, phase } = useSyncPull(area, sync);
  const now = useMinuteClock(phase !== "idle");
  // アイコンは半回転で同じ形になる。引き切った所で半回転にし、回り始めるときに向きを跳ばせない。
  const turn = useTransform(height, [0, SYNC_PULL_HEIGHT], [0, 180]);
  const opacity = useTransform(height, [12, 48], [0, 1]);
  const syncing = phase === "syncing";
  return (
    <m.div
      ref={area}
      aria-hidden="true"
      data-slot="sync-pull"
      style={{ height }}
      className="relative overflow-clip md:hidden"
    >
      {sync.summary !== undefined && (
        <m.div
          style={{ opacity }}
          className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2 text-note text-muted-foreground"
        >
          <m.span
            // 頼んだ後は、CSS で回すので、引いた分の向きを外す。
            style={{ rotate: syncing || reduceMotion ? 0 : turn }}
            className="inline-flex shrink-0"
          >
            <RefreshCwIcon
              className={cn(
                "size-4 transition-colors",
                (phase === "ready" || syncing) && "text-primary",
                syncing && !reduceMotion && "animate-spin",
              )}
            />
          </m.span>
          <span className="text-balance">
            {githubSyncPullText(sync.summary, syncing || sync.syncing, now)}
          </span>
        </m.div>
      )}
    </m.div>
  );
}
