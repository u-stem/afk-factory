import { useEffect, useRef, useState } from "react";

import {
  type AddWorkItemBody,
  checkWorkItemReadiness,
} from "@/client/features/work-items/api/work-items-api";
import type { SaveFailure } from "@/client/features/work-items/lib/form-errors";
import {
  IDLE_VIEW,
  isStale,
  readinessKey,
  type ReadinessView,
  settleCheck,
} from "@/client/features/work-items/lib/readiness-check";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";

// 領域の高さの動き(`HEIGHT_REVEAL` は 0.2 秒)が終わるまでの待ち。終わる前は、運ぶ先の高さが定まらない。
const REGION_SETTLE_MS = 250;

/**
 * 足す前の確かめを、ダイアログの中で動かす。追加と編集のダイアログが使う。
 *
 * 確かめは、押したときだけ動く。保存は、確かめを待たず、確かめに止められない。
 * 確かめている間も、入力と保存は押せる。
 * ダイアログを閉じるか、確かめをやめるときは、通信を切る(`AbortController`)。サーバーは、切れたことを知って、エージェントを止める。
 * 切れた確かめの結果は、捨てる。
 * 結果の領域は、本文のスクロールの終わりにあり、背の高い入力では画面の外になる。
 * 押したあとと、結果が替わったあとに、領域が見える所まで運ぶ(`block: "nearest"` なので、見えているときは動かさない)。
 * 運ぶのは、領域の高さの動きが終わってから。動きを減らす設定のときは、滑らかに動かさず、すぐ着く。
 * 閉じている間は、結果を消さない。閉じる動きの途中で消すと、中身が消えるちらつきになる。消すのは `reset` で、閉じる動きが終わってから呼ぶ。
 *
 * @param open ダイアログが開いているか。閉じたら、動いている確かめをやめる。
 * @param body 今の入力から作った、確かめに送る本文。描くたびに作り直してよい。結果が、確かめた入力から変わったかを決めるのに使う。
 * @param report 結果をフォームに知らせる。入力が決まりに合ったとき(`onValid`)と、欄かフォームに出す失敗(`onFailure`)。
 *   失敗は、保存の失敗と同じ形で、同じ道で欄に出る。
 * @returns `regionRef` は結果の領域の要素に付ける ref。`view` は結果の領域に出す状態。`stale` は、結果が入力を変える前のものか。
 *   `checking` は確かめの途中か。`pending` は少し続いたか(速い確かめで、回る印が一瞬だけ出ないように、遅らせて true にする)。
 *   `check` は確かめを始める。途中なら何もしない。`reset` は、動いている確かめをやめ、領域を空に戻す。
 */
export function useReadinessCheck({
  open,
  body,
  onValid,
  onFailure,
}: {
  open: boolean;
  body: AddWorkItemBody;
  onValid: () => void;
  onFailure: (failure: SaveFailure) => void;
}) {
  const [view, setView] = useState<ReadinessView>(IDLE_VIEW);
  // 動いている確かめの合図。途中でなければ undefined。二重に始めないよう、状態でなく ref で持つ。
  const running = useRef<AbortController | undefined>(undefined);
  // 最新の描画の本文と知らせ先。結果を待つ処理は、待ち始めた描画のものを持っているため。
  const latest = useRef({ body, onValid, onFailure });
  latest.current = { body, onValid, onFailure };

  const abort = () => {
    running.current?.abort();
    running.current = undefined;
  };

  const key = readinessKey(body);
  const checking = view.phase === "checking";
  const pending = usePendingDelay(checking);
  const regionRef = useRef<HTMLDivElement>(null);
  const reduceMotion = usePrefersReducedMotion();

  // 領域の中身が替わったら、見える所まで運ぶ。入力を変えただけ(古い印)では運ばない。
  const shown = view.phase === "done" ? `done-${view.key}` : view.phase;
  useEffect(() => {
    if (shown === "idle") return;
    const timer = setTimeout(
      () =>
        regionRef.current?.scrollIntoView({
          block: "nearest",
          behavior: reduceMotion ? "instant" : "smooth",
        }),
      REGION_SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [shown, reduceMotion]);

  // 閉じたら、通信を切る。領域は、閉じる動きが終わるまで残す。
  useEffect(() => {
    if (!open) abort();
  }, [open]);

  // 外れたときも、通信を切る。
  useEffect(() => abort, []);

  const check = async () => {
    if (running.current !== undefined) return;
    const controller = new AbortController();
    running.current = controller;
    setView({ phase: "checking" });
    const sent = readinessKey(latest.current.body);
    const result = await checkWorkItemReadiness(
      latest.current.body,
      controller.signal,
    );
    // やめた確かめの結果は捨てる。領域は、やめた側が決める。
    if (controller.signal.aborted) return;
    running.current = undefined;
    const settled = settleCheck(result, sent);
    setView(settled.view);
    if (settled.outcome.kind === "valid") latest.current.onValid();
    if (settled.outcome.kind === "failed") {
      latest.current.onFailure(settled.outcome.failure);
    }
  };

  const reset = () => {
    abort();
    setView(IDLE_VIEW);
  };

  return {
    regionRef,
    view,
    stale: isStale(view, key),
    checking,
    pending,
    check: () => {
      void check();
    },
    reset,
  };
}
