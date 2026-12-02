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
  afterIdOf,
  EMPTY_SAVE_QUEUE,
  hasDragMoved,
  moveByStep,
  movedAnnouncement,
  movedBeyondDragThreshold,
  reorderFailureMessage,
  type SaveQueue,
  type SaveQueueEvent,
  startsReorderDrag,
  stepSaveQueue,
} from "@/client/features/work-items/lib/reorder";

/** 一覧の並べ替えの状態と操作。 */
export type WorkItemOrder = {
  /** 画面に並べる順の項目。 */
  readonly rows: readonly WorkItemSummary[];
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

// 行のリンクの目印(work-items-page.tsx の `data-work-item-link`)から、リンクを探す。
function findLink(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-work-item-link="${CSS.escape(id)}"]`,
  );
}

/**
 * 一覧の並べ替えを扱う。
 *
 * 置いたとき(⌥+↑↓ では押すたび)に画面の順を先に替え、動かした操作を1つずつ順に送る。
 * 全部送り終えたら、1回だけ読み直す。
 * つかんでいる間と、保存して読み直すまでの間は、loader の順を画面に当てない。
 * 2回目のドラッグの最中に、1回目の読み直しが返っても、行が跳ねて戻らないようにするため。
 * 保存に失敗したら、残りを捨て、エラーのトーストを出して読み直す。行は保存されている順へ滑って戻る。
 *
 * @param items loader が読んだ、並び順の一覧。
 * @returns 画面に並べる順の項目と、並べ替えの操作。
 */
export function useWorkItemOrder(
  items: readonly WorkItemSummary[],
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
  const keyMovedId = useRef<string>(undefined);
  // マウスを押した位置。クリックまでに、ドラッグの始まる距離を動いたかを調べる。
  const pointerDownAt = useRef<{ x: number; y: number }>(undefined);
  // 影を外へ描いている行の ID。state の `raised` と同じ内容を、すぐ書き換わる形で持つ。
  // motion は、離したときの `onDragTransitionEnd` を、離した時点のものに決める。
  // 離すのが、つかんだ更新の反映より早いと、描画時の `raised` には、まだその行がないため。
  const raisedRef = useRef(new Set<string>());
  // 影を外へ描くのをやめるのは、行が収まり、地と影が消え終わってから。どちらが先でもよいので、済んだほうを覚える。
  // 2つとも、raisedRef にある行の ID だけを持つ。
  const snapEnded = useRef(new Set<string>());
  const fadeEnded = useRef(new Set<string>());
  // 今のつかみで、つかんだ状態が実際に描かれた行の ID。
  // 動かし始めた直後に離すと、つかむと放すが1回の更新にまとまり、地と影の層が一度も描かれない。
  // その行では、層の動きが終わる知らせも来ないので、放すときに消え終わったことにする。
  const liftRendered = useRef(new Set<string>());
  // つかみ直したとき、前のつかみの地と影がまだ消えている途中だった行の ID。
  // 層は消える途中のまま動き続け、その知らせが来るので、放すときに消え終わったことにしない。
  const fadeOverlap = useRef(new Set<string>());

  const byId = new Map(items.map((item) => [item.id, item]));
  // ほかで消された項目は、画面の順にあっても描かない。
  const rows = (localOrder ?? items.map((item) => item.id)).flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
  const shownIds = rows.map((item) => item.id);
  // 一覧から消えた行は、描かないので、影も外へ描かない。
  const raisedIds = new Set([...raised].filter((id) => shownIds.includes(id)));
  // 操作の関数から、最新の画面の順を読む。
  const latest = useRef(shownIds);
  useLayoutEffect(() => {
    latest.current = shownIds;
  });

  // 消えた行の ID を残さない。同じ ID の行が戻ってきたとき、影を外へ描いたままにしないため。
  useEffect(() => {
    if (raisedIds.size === raised.size) return;
    for (const id of raised) {
      if (raisedIds.has(id)) continue;
      raisedRef.current.delete(id);
      snapEnded.current.delete(id);
      fadeEnded.current.delete(id);
      liftRendered.current.delete(id);
      fadeOverlap.current.delete(id);
    }
    // 反映の間につかんだ行を消さないよう、今の集合から、描いている行だけを残す。
    setRaised(
      (current) =>
        new Set([...current].filter((id) => raisedRef.current.has(id))),
    );
  });

  // つかんだ状態が描かれたとき、層はこれから出てくる。前のつかみの「消え終わった」印は、ここで捨てる。
  // つかんだ更新が反映される前に前の消える動きが終わると、古い描画のまま知らせが届き、今のつかみの印になってしまう。
  // つかんだ時点では、その印が前のものか今のものか区別できないので、描かれた時点で捨てる。
  // 描かれずに放した行は、層が消えた状態のままなので、その印をそのまま使える。
  useLayoutEffect(() => {
    if (liftedId === undefined) return;
    liftRendered.current.add(liftedId);
    fadeEnded.current.delete(liftedId);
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

  function release(id: string): void {
    if (!snapEnded.current.has(id) || !fadeEnded.current.has(id)) return;
    raisedRef.current.delete(id);
    snapEnded.current.delete(id);
    fadeEnded.current.delete(id);
    liftRendered.current.delete(id);
    fadeOverlap.current.delete(id);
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

  function save(id: string, order: readonly string[]): void {
    dispatch({ type: "add", move: { id, afterId: afterIdOf(order, id) } });
    announce(order.indexOf(id) + 1);
  }

  return {
    rows,
    liftedId,
    raisedIds,
    announcement,
    startDrag(id) {
      dragStarted.current = true;
      dragStartOrder.current = latest.current;
      setLocalOrder(latest.current);
      setLiftedId(id);
      // 前にこの行を置いたときの、済んだ印を捨てる。今回の収まりと消え終わりを待つため。
      // 消え終わった印と、描かれた印を捨てる前に、前の地と影が消える途中かを控える。
      // 「消え終わった」印は、つかんだ状態が描かれたときに捨てる(useLayoutEffect)。
      if (liftRendered.current.has(id) && !fadeEnded.current.has(id)) {
        fadeOverlap.current.add(id);
      } else {
        fadeOverlap.current.delete(id);
      }
      raisedRef.current.add(id);
      snapEnded.current.delete(id);
      liftRendered.current.delete(id);
      setRaised((current) => new Set(current).add(id));
    },
    reorder(ids) {
      latest.current = ids;
      setLocalOrder(ids);
    },
    endDrag(id) {
      // 保存を待ち行列に入れてから放す。loader の順へ戻る判定が、保存の前に走らないようにするため。
      // 読み直しで、動かした行や、ほかの行が消えたときに、保存しないようにする。
      if (hasDragMoved(id, dragStartOrder.current, latest.current)) {
        save(id, latest.current);
      }
      setLiftedId(undefined);
      // つかんだ層が一度も描かれず、前のつかみの消える動きも続いていなければ、消える動きは起きない。
      // 消え終わったことにして、収まりだけを待つ。
      if (
        raisedRef.current.has(id) &&
        !liftRendered.current.has(id) &&
        !fadeOverlap.current.has(id)
      ) {
        fadeEnded.current.add(id);
        release(id);
      }
    },
    settleDrag(id) {
      // 影を外へ描いていない行の印は覚えない。
      if (!raisedRef.current.has(id)) return;
      snapEnded.current.add(id);
      release(id);
    },
    finishLiftFade(id) {
      // 行が入ったときにも、地と影の動きは終わるので、影を外へ描いている行だけを数える。
      if (!raisedRef.current.has(id)) return;
      fadeEnded.current.add(id);
      release(id);
    },
    moveByKey(id, step) {
      const next = moveByStep(latest.current, id, step);
      if (next === undefined) return;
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
