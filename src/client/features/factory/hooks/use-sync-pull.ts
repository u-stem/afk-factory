import { animate, type MotionValue, useMotionValue } from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import type { GithubSync } from "@/client/features/factory/hooks/use-github-sync";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { SHEET_SPRING } from "@/client/lib/motion";
import {
  reachesSync,
  SYNC_REST_HEIGHT,
  syncPullHeight,
} from "@/client/lib/pull-to-sync";
import { watchPull } from "@/client/lib/watch-pull";

// 同期がすぐ終わっても、頼めたことが分かるように、回し続ける長さ(ms)。
const SYNCING_MS = 700;
// 終わった後に、新しい時刻を見せておく長さ(ms)。
const DONE_MS = 800;

/**
 * 引く動きの段階。`ready` は、ここで離すと同期を頼む所まで引いたとき、`done` は、読み終えて閉じる前である。
 */
type SyncPullPhase = "idle" | "pulling" | "ready" | "syncing" | "done";

/**
 * スマホの幅で、画面の先頭を下へ引いて、同期を頼む。
 *
 * 引けるのは、画面をいちばん上まで戻したときだけである。途中では、下へ動く指は、上へ戻って読むためのものである。
 * 終わったときに画面を流していたら、先頭へ戻るまで閉じない。閉じると、読んでいる行が跳ぶためである。
 *
 * @param area 引いた分だけ開く所。これを含む `main` の、どこからでも引ける。
 * @param sync 頼む同期。
 * @returns 開いている高さと、引く動きの段階。
 */
export function useSyncPull(
  area: RefObject<HTMLElement | null>,
  sync: GithubSync,
): { readonly height: MotionValue<number>; readonly phase: SyncPullPhase } {
  const height = useMotionValue(0);
  const enabled = usePhoneWidth();
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<SyncPullPhase>("idle");

  const settle = useEffectEvent((to: number) => {
    void animate(height, to, reduced ? { duration: 0 } : SHEET_SPRING);
  });
  const close = useEffectEvent(() => {
    setPhase("idle");
    settle(0);
  });
  const starts = useEffectEvent(() => phase === "idle" && window.scrollY <= 0);
  const follow = useEffectEvent((from: number, dy: number) => {
    height.set(from + syncPullHeight(dy));
    setPhase(reachesSync(height.get()) ? "ready" : "pulling");
  });
  const release = useEffectEvent((lifted: boolean) => {
    if (!lifted || !reachesSync(height.get())) {
      close();
      return;
    }
    setPhase("syncing");
    settle(SYNC_REST_HEIGHT);
    sync.sync();
  });

  useEffect(() => {
    const main = area.current?.closest("main");
    if (!enabled || main === null || main === undefined) return;
    // 引き始めたときの高さ。閉じる途中でつかんだときに、跳ばないようにする。
    let from = 0;
    return watchPull(main, {
      starts,
      onStart: () => {
        height.stop();
        from = height.get();
      },
      onMove: (dy) => follow(from, dy),
      onEnd: (velocity) => release(velocity !== null),
    });
  }, [area, enabled, height]);

  const waiting = phase === "syncing" && !sync.syncing;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setPhase("done"), SYNCING_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  useEffect(() => {
    if (phase !== "done") return;
    const leaving = new AbortController();
    const closeAtTop = () => {
      if (window.scrollY <= 0) close();
    };
    const timer = setTimeout(() => {
      closeAtTop();
      window.addEventListener("scroll", closeAtTop, {
        passive: true,
        signal: leaving.signal,
      });
    }, DONE_MS);
    return () => {
      clearTimeout(timer);
      leaving.abort();
    };
  }, [phase]);

  return { height, phase };
}
