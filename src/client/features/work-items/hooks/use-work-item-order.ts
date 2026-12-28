import { useRouter } from "@tanstack/react-router";
import {
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { notifyError } from "@/client/components/toaster";
import {
  moveWorkItem,
  type WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  isInScope,
  type ListScope,
} from "@/client/features/work-items/lib/list-scope";
import {
  afterIdOf,
  EMPTY_SAVE_QUEUE,
  hasDragMoved,
  moveByStep,
  movedAnnouncement,
  movedBeyondDragThreshold,
  reorderableIds,
  reorderFailureMessage,
  type SaveQueue,
  type SaveQueueEvent,
  startsReorderDrag,
  stepSaveQueue,
  weaveVisibleOrder,
} from "@/client/features/work-items/lib/reorder";

/** 一覧の並べ替えの状態と操作。 */
export type WorkItemOrder = {
  /** 画面に並べる順の、終わっていないタスクのすべて。絞らない。行を組み立てるとき、親と元のタスクを引くため。 */
  readonly items: readonly WorkItemSummary[];
  /** 並べ替えられるタスク(画面に並べる着手待ちのタスク)の ID。画面に並べる順。 */
  readonly reorderableIds: readonly string[];
  /** つかんでいる行の ID。 */
  readonly liftedId: string | undefined;
  /**
   * 影を一覧の外へ描いている行の ID。
   * つかんでから、行が収まり、地と影が消えるまで残る。
   * 続けてつかむと、前の行が収まる前に2つ以上になる。
   */
  readonly raisedIds: ReadonlySet<string>;
  /** `aria-live` で読み上げる文。 */
  readonly announcement: string;
  /** motion の `onDragStart` で呼ぶ。 */
  readonly startDrag: (id: string) => void;
  /** motion の `onReorder` で呼ぶ。ドラッグの間、順が替わるたびに呼ばれる。 */
  readonly reorder: (ids: string[]) => void;
  /** motion の `onDragEnd` で呼ぶ。順が変わっていれば保存する。 */
  readonly endDrag: (id: string) => void;
  /** motion の `onDragTransitionEnd` で呼ぶ。置いた行が収まった後に呼ばれる。 */
  readonly settleDrag: (id: string) => void;
  /** つかんだ行の地と影が、消え終わったときに呼ぶ。 */
  readonly finishLiftFade: (id: string) => void;
  /** ⌥+↑↓ で1段動かして保存する。端で動かせなければ何もしない。 */
  readonly moveByKey: (id: string, step: -1 | 1) => void;
  /** 一覧(`Reorder.Group`)に付ける。ドラッグを始めた後のクリックで、詳細を開かないようにする。 */
  readonly clickGuard: {
    readonly onPointerDownCapture: (event: PointerEvent) => void;
    readonly onClickCapture: (event: MouseEvent) => void;
  };
};

// 行のリンクの目印(work-row-content.tsx の `data-work-item-link`)から、リンクを探す。目印は、タスクの ID を空白で区切って並べたものである。
function findLink(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-work-item-link~="${CSS.escape(id)}"]`,
  );
}

/**
 * 一覧の並べ替えを扱う。並べ替えられるのは、着手待ちの区切りに自分の行を持つタスクだけである(`reorderableIds`)。
 *
 * 置いたとき(⌥+↑↓ では押すたび)に画面の順を先に替え、動かした操作を1つずつ順に送る。
 * 全部送り終えたら、1回だけ読み直す。
 * つかんでいる間と、保存して読み直すまでの間は、loader の順を画面に当てない。
 * 2回目のドラッグの最中に、1回目の読み直しが返っても、行が跳ねて戻らないようにするため。
 * 保存に失敗したら、残りを捨て、エラーのトーストを出して読み直す。行は保存されている順へ滑って戻る。
 * 並べ替えの状態は、絞らずに、着手待ちでないタスクも含めた全件で持ち、描くときに絞る。
 * 着手待ちのタスクの中で動かした結果は、全体の順に織り込む(`weaveVisibleOrder`)。読み上げは、見えている着手待ちの中の位置で言う。
 *
 * @param items loader が読んだ、並び順の一覧。絞らずに全件を渡す。
 * @param scope 一覧に並べる範囲。並べ替えの順と読み上げの位置は、見えている行の中で数える。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時を待つタスクを、並べ替えから除くのに使う。
 * @returns 画面に並べる順のタスクと、並べ替えの操作。
 */
export function useWorkItemOrder(
  items: readonly WorkItemSummary[],
  scope: ListScope,
  now: number,
): WorkItemOrder {
  const router = useRouter();
  // 画面だけで先に替えた順。undefined の間は、loader の順に従う。
  const [localOrder, setLocalOrder] = useState<readonly string[]>();
  const [liftedId, setLiftedId] = useState<string>();
  const [raised, setRaised] = useState<ReadonlySet<string>>(() => new Set());
  // 送っている保存も、読み直しもない。
  const [settled, setSettled] = useState(true);
  const [announcement, setAnnouncement] = useState("");
  const queue = useRef<SaveQueue>(EMPTY_SAVE_QUEUE);
  const reloads = useRef(0);
  const dragStartOrder = useRef<readonly string[]>([]);
  const dragStarted = useRef(false);
  // つかんでいる行の ID。motion の `onReorder` は、動かした行を教えないため。
  const draggingId = useRef<string>(undefined);
  const keyMovedId = useRef<string>(undefined);
  // マウスを押した位置。クリックまでに、ドラッグの始まる距離を動いたかを調べる。
  const pointerDownAt = useRef<{ x: number; y: number }>(undefined);
  // 影を外へ描いている行の ID。state の `raised` と同じ内容を、すぐ書き換わる形で持つ。
  // motion は、離したときの `onDragTransitionEnd` を、離した時点のものに決める。
  // 離すのが、つかんだ更新の反映より早いと、描画時の `raised` には、まだその行がないため。
  const raisedRef = useRef(new Set<string>());
  // 影を外へ描くのをやめるのは、行が収まり、地と影が消え終わってから。
  // 収まった行の ID。raisedRef にある行だけを持つ。
  const snapEnded = useRef(new Set<string>());
  // 地と影の層が描かれ、まだ消え終わった知らせを出していない行の ID。「消える動きを待っている」行。
  // ここに入れるのは、つかんだ状態が画面に反映されたとき(下の useLayoutEffect)だけ。
  // - 動かし始めた直後に離すと、つかむと放すが1回の更新にまとまり、層は描かれない。待つ動きがないので、ここに入らない。
  // - 置いてすぐつかみ直しても、前の消える動きが終わるまで、ここに残る。
  // - 反映前の古い描画で届く知らせは、層が消えたことを本当に示す。ここへの追加は反映のときなので、今のつかみには数えない。
  // - 反映後の知らせは、つかんでいる間は無視する(finishLiftFade の呼び元)。
  // - 動きが途中で割り込まれたときは、知らせが来ない。
  const shadowShown = useRef(new Set<string>());

  const byId = new Map(items.map((item) => [item.id, item]));
  // ほかで消されたタスクは、画面の順にあっても描かない。
  const ordered = (localOrder ?? items.map((item) => item.id)).flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
  const orderIds = ordered.map((item) => item.id);
  const inScope = (id: string) => {
    const item = byId.get(id);
    return item !== undefined && isInScope(item, scope);
  };
  // 全体の順から、並べ替えられるタスク(着手待ちで、見えているタスク)の ID を取り出す。
  const visibleOf = (order: readonly string[]) =>
    reorderableIds(order, byId, scope, now);
  const movableIds = visibleOf(orderIds);
  // 一覧から消えた行と、絞って描かない行と、着手待ちでなくなった行は、影も外へ描かない。
  const raisedIds = new Set(
    [...raised].filter((id) => movableIds.includes(id)),
  );
  // 操作の関数から、最新の全体の順を読む。
  const latest = useRef<readonly string[]>(orderIds);
  useLayoutEffect(() => {
    latest.current = orderIds;
  });

  // 消えた行の ID を残さない。同じ ID の行が戻ってきたとき、影を外へ描いたままにしないため。
  useEffect(() => {
    if (raisedIds.size === raised.size) return;
    for (const id of raised) {
      if (raisedIds.has(id)) continue;
      raisedRef.current.delete(id);
      snapEnded.current.delete(id);
      shadowShown.current.delete(id);
    }
    // 反映の間につかんだ行を消さないよう、今の集合から、描いている行だけを残す。
    setRaised(
      (current) =>
        new Set([...current].filter((id) => raisedRef.current.has(id))),
    );
  });

  // つかんだ状態が描かれたとき、層はこれから出てくる。消える動きを待つ行として覚える。
  useLayoutEffect(() => {
    if (liftedId !== undefined) shadowShown.current.add(liftedId);
  }, [liftedId]);

  // 保存と読み直しが済み、つかんでもいなければ、loader の順に戻る。
  // 読み直した順は画面の順と同じなので、行は動かない。
  useEffect(() => {
    if (settled && liftedId === undefined) setLocalOrder(undefined);
  }, [settled, liftedId]);

  // つかんでいる間は、どこにいてもつかんでいる手のカーソルにする(index.css の `data-reordering`)。
  useEffect(() => {
    if (liftedId === undefined) return;
    const root = document.documentElement;
    root.toggleAttribute("data-reordering", true);
    return () => {
      root.toggleAttribute("data-reordering", false);
    };
  }, [liftedId]);

  // ⌥+↑↓ で動かした行が画面の外に出たら、見える位置までスクロールし、フォーカスをリンクに残す。
  useLayoutEffect(() => {
    const id = keyMovedId.current;
    if (id === undefined) return;
    keyMovedId.current = undefined;
    const link = findLink(id);
    if (link === null) return;
    link.closest("li")?.scrollIntoView({ block: "nearest" });
    if (document.activeElement !== link) link.focus({ preventScroll: true });
  });

  // 行が収まり、消える動きを待ってもいなければ、影を外へ描くのをやめる。
  function release(id: string): void {
    // 層の動きは、つかんだことのない行でも終わる(行が入ったときなど)。そのたびに影を外へ描くのをやめる処理を、走らせない。
    if (
      !raisedRef.current.has(id) ||
      !snapEnded.current.has(id) ||
      shadowShown.current.has(id)
    ) {
      return;
    }
    raisedRef.current.delete(id);
    snapEnded.current.delete(id);
    setRaised((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  function updateSettled(): void {
    setSettled(queue.current.sending === undefined && reloads.current === 0);
  }

  // 非同期の結果からも呼ぶので、状態は ref と setState の関数だけを読む。
  function dispatch(event: SaveQueueEvent): void {
    const step = stepSaveQueue(queue.current, event);
    queue.current = step.queue;
    if (step.send !== undefined) {
      const { id, afterId } = step.send;
      void moveWorkItem(id, afterId).then((result) => {
        if (!result.ok) notifyError(reorderFailureMessage(result.reason));
        dispatch(result.ok ? { type: "saved" } : { type: "failed" });
      });
    }
    if (step.reload) {
      reloads.current += 1;
      void router
        .invalidate()
        .catch(() => undefined)
        .finally(() => {
          reloads.current -= 1;
          updateSettled();
        });
    }
    updateSettled();
  }

  function announce(rank: number): void {
    const text = movedAnnouncement(rank);
    // 同じ文が続くと読み上げられないので、末尾の空白の有無で別の文にする。
    setAnnouncement((previous) => (previous === text ? `${text} ` : text));
  }

  // 全体の順から直前のタスクを決める。
  // 直前のタスクは、着手待ちでないタスクのこともある。並び順は全体で1本のため。
  function save(id: string, order: readonly string[]): void {
    dispatch({ type: "add", move: { id, afterId: afterIdOf(order, id) } });
    announce(visibleOf(order).indexOf(id) + 1);
  }

  return {
    items: ordered,
    reorderableIds: movableIds,
    liftedId,
    raisedIds,
    announcement,
    startDrag(id) {
      draggingId.current = id;
      dragStarted.current = true;
      dragStartOrder.current = latest.current;
      setLocalOrder(latest.current);
      setLiftedId(id);
      // 前にこの行を置いたときの、収まった印を捨てる。今回の収まりを待つため。
      // 消える動きを待つ印(shadowShown)は触らない。前の動きが本当に終わるまで、残すため。
      raisedRef.current.add(id);
      snapEnded.current.delete(id);
      setRaised((current) => new Set(current).add(id));
    },
    reorder(ids) {
      const id = draggingId.current;
      if (id === undefined) return;
      const next = weaveVisibleOrder(latest.current, ids, id, inScope);
      latest.current = next;
      setLocalOrder(next);
    },
    endDrag(id) {
      // 保存を待ち行列に入れてから放す。loader の順へ戻る判定が、保存の前に走らないようにするため。
      // 読み直しで、動かした行や、ほかの行が消えたときに、保存しないようにする。
      // 見えている順が変わっていなければ、保存せず、つかむ前の全体の順へ戻す。
      // 絞った一覧では、置き直しても全体の順が元に戻らないことがあるため。
      if (
        hasDragMoved(
          id,
          visibleOf(dragStartOrder.current),
          visibleOf(latest.current),
        )
      ) {
        save(id, latest.current);
      } else {
        latest.current = dragStartOrder.current;
        setLocalOrder(dragStartOrder.current);
      }
      draggingId.current = undefined;
      setLiftedId(undefined);
    },
    settleDrag(id) {
      // 影を外へ描いていない行の印は覚えない。
      if (!raisedRef.current.has(id)) return;
      snapEnded.current.add(id);
      release(id);
    },
    finishLiftFade(id) {
      shadowShown.current.delete(id);
      release(id);
    },
    moveByKey(id, step) {
      const moved = moveByStep(visibleOf(latest.current), id, step);
      if (moved === undefined) return;
      const next = weaveVisibleOrder(latest.current, moved, id, inScope);
      latest.current = next;
      keyMovedId.current = id;
      setLocalOrder(next);
      save(id, next);
    },
    clickGuard: {
      onPointerDownCapture(event) {
        dragStarted.current = false;
        pointerDownAt.current = startsReorderDrag(event.nativeEvent)
          ? { x: event.clientX, y: event.clientY }
          : undefined;
      },
      onClickCapture(event) {
        // motion は、順が変わったときだけクリックを捨てる。
        // 少し動かして元の場所で離したときにも詳細を開かないよう、動かし始めたら捨てる。
        // 距離も見る。動かし始めた直後に離すと、ドラッグの始まりがクリックより後になるため。
        // キーボードの Enter のクリック(detail が 0)は捨てない。
        const down = pointerDownAt.current;
        const moved =
          down !== undefined &&
          movedBeyondDragThreshold(down, {
            x: event.clientX,
            y: event.clientY,
          });
        if ((!dragStarted.current && !moved) || event.detail === 0) return;
        dragStarted.current = false;
        pointerDownAt.current = undefined;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}
