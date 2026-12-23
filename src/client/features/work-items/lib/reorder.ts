import { type TodoItem, todoSectionOf } from "@/shared/work-item-sections";

// 着手待ちの区切りに並ぶ項目か。予約と結果待ちの区切りに並ぶ項目は、枠が空いても順番では始まらないので、除く。
function isQueued(
  item: TodoItem | undefined,
  now: number,
  autoRun: boolean | undefined,
): boolean {
  return (
    item?.status === "todo" && todoSectionOf(item, now, autoRun) === "todo"
  );
}

/** 保存を待つ並べ替え。`afterId` は直前に来る項目の ID で、先頭なら null。 */
type PendingMove = {
  readonly id: string;
  readonly afterId: string | null;
};

/**
 * 並べ替えの保存の待ち行列。
 *
 * 1つずつ順に送る。続けて動かしたとき、後の操作が先に届いて順が崩れないようにするため。
 * `sending` は今送っているもの。
 */
export type SaveQueue = {
  readonly sending: PendingMove | undefined;
  readonly waiting: readonly PendingMove[];
};

export const EMPTY_SAVE_QUEUE: SaveQueue = { sending: undefined, waiting: [] };

/** 待ち行列に起きる出来事。足す、今送ったものが保存できた、失敗した、の3つ。 */
export type SaveQueueEvent =
  | { readonly type: "add"; readonly move: PendingMove }
  | { readonly type: "saved" }
  | { readonly type: "failed" };

/** 出来事を当てた後の待ち行列と、次にすること。 */
export type SaveQueueStep = {
  readonly queue: SaveQueue;
  /** 今送るもの。送らないなら undefined。 */
  readonly send: PendingMove | undefined;
  /** 一覧を読み直すか。 */
  readonly reload: boolean;
};

/**
 * 保存の待ち行列に出来事を当てる。
 *
 * 全部送り終えたら、1回だけ読み直す。
 * 失敗したら、残りを捨てて読み直す。残りは、失敗した操作の後の画面の順をもとにしているため。
 *
 * @param queue 今の待ち行列。
 * @param event 起きた出来事。
 * @returns 当てた後の待ち行列と、次に送るもの、読み直すか。
 */
export function stepSaveQueue(
  queue: SaveQueue,
  event: SaveQueueEvent,
): SaveQueueStep {
  switch (event.type) {
    case "add":
      return queue.sending === undefined
        ? {
            queue: { sending: event.move, waiting: [] },
            send: event.move,
            reload: false,
          }
        : {
            queue: {
              sending: queue.sending,
              waiting: [...queue.waiting, event.move],
            },
            send: undefined,
            reload: false,
          };
    case "saved": {
      const [next, ...rest] = queue.waiting;
      return next === undefined
        ? { queue: EMPTY_SAVE_QUEUE, send: undefined, reload: true }
        : {
            queue: { sending: next, waiting: rest },
            send: next,
            reload: false,
          };
    }
    case "failed":
      return { queue: EMPTY_SAVE_QUEUE, send: undefined, reload: true };
  }
}

/**
 * 全体の順から、並べ替えられる項目の ID を取り出す。
 *
 * 並べ替えられるのは、着手待ちの項目だけである。ファクトリーが上から順に始めるのは、着手待ちの項目だけのため。
 * 開始日時を待つ項目(予約の区切りに並ぶもの)と、ほかの作業か CI の終わりを待つ項目(結果待ちの区切りに並ぶもの)も除く。上から順には始まらないため。
 * 絞った一覧では、そのプロダクトの項目だけにする。
 *
 * @param order 全体の順の ID。
 * @param items ID から引く項目。ないもの(ほかで消された項目)は除く。
 * @param productId 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @param autoRun 自動進行が入っているか。読めていなければ undefined。
 * @returns 並べ替えられる項目の ID。全体の順のまま。
 */
export function reorderableIds(
  order: readonly string[],
  items: ReadonlyMap<string, TodoItem & { readonly productId: string | null }>,
  productId: string | undefined,
  now: number,
  autoRun: boolean | undefined,
): string[] {
  return order.filter((id) => {
    const item = items.get(id);
    return (
      item !== undefined &&
      isQueued(item, now, autoRun) &&
      (productId === undefined || item.productId === productId)
    );
  });
}

/**
 * 着手待ちの項目の、全体の順の中での順位を決める。
 *
 * 着手待ちの項目だけを 1 から数える。ほかの状態の項目と、予約と結果待ちの区切りに並ぶ項目は、ファクトリーが着手する順に関わらないため。
 * 絞った一覧でも、絞る前の着手待ちの項目の中での順位にする(1、4、7 のように飛ぶ)。
 *
 * @param order 全体の順の ID。
 * @param items ID から引く項目。ないもの(ほかで消された項目)は数えない。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @param autoRun 自動進行が入っているか。読めていなければ undefined。
 * @returns 着手待ちの項目の ID から、順位への対応。
 */
export function todoRanks(
  order: readonly string[],
  items: ReadonlyMap<string, TodoItem>,
  now: number,
  autoRun: boolean | undefined,
): ReadonlyMap<string, number> {
  const todo = order.filter((id) => isQueued(items.get(id), now, autoRun));
  return new Map(todo.map((id, index) => [id, index + 1]));
}

/**
 * 並びの中で、項目の直前にある項目の ID を返す。
 *
 * @param order 新しい順の ID。
 * @param id 動かした項目の ID。
 * @returns 直前の項目の ID。先頭なら null。
 */
export function afterIdOf(order: readonly string[], id: string): string | null {
  // `id` は並びにある前提。ないときは先頭と同じ null になる。
  return order.slice(0, Math.max(order.indexOf(id), 0)).at(-1) ?? null;
}

/**
 * 並べ替えられる項目(`reorderableIds`)の中で動かした結果を、全体の順に織り込む。
 *
 * 並び順は全体で1本なので、見えていない項目(着手待ちでない項目と、予約と結果待ちの区切りに並ぶ項目と、絞った一覧のほかのプロダクトの項目)の位置は変えない。
 * 動かした項目は、見えている直前の項目の直後に置く。見えている先頭へ動かしたときは、見えている次の項目の直前に置く。
 * 全体の順から `afterId` を決めるので、保存の API は絞らない一覧と同じものを使える。
 *
 * @param order 全体の今の順の ID。
 * @param visibleOrder 並べ替えられる項目の、動かした後の順の ID。
 * @param id 動かした項目の ID。
 * @returns 全体の新しい順。動かした項目がどちらかの並びにないときと、置く目安になる項目が全体の順にないときは、`order` と同じ順。
 */
export function weaveVisibleOrder(
  order: readonly string[],
  visibleOrder: readonly string[],
  id: string,
): string[] {
  const at = visibleOrder.indexOf(id);
  if (at === -1 || !order.includes(id)) return [...order];
  const rest = order.filter((other) => other !== id);
  const above = visibleOrder[at - 1];
  if (above !== undefined && rest.includes(above)) {
    rest.splice(rest.indexOf(above) + 1, 0, id);
    return rest;
  }
  const below = visibleOrder[at + 1];
  if (below !== undefined && rest.includes(below)) {
    rest.splice(rest.indexOf(below), 0, id);
    return rest;
  }
  return [...order];
}

/**
 * 項目を1段上か下へ動かした並びを返す。
 *
 * @param order 今の順の ID。一覧では、並べ替えられる項目の ID だけを渡す。
 * @param id 動かす項目の ID。
 * @param step -1 なら上へ、1 なら下へ。
 * @returns 動かした後の順。端から外へ動かすときと、項目がないときは undefined。
 */
export function moveByStep(
  order: readonly string[],
  id: string,
  step: -1 | 1,
): string[] | undefined {
  const from = order.indexOf(id);
  const to = from + step;
  if (from === -1 || to < 0 || to >= order.length) return undefined;
  const next = order.filter((other) => other !== id);
  next.splice(to, 0, id);
  return next;
}

/**
 * ドラッグで動かした項目の順が、本当に変わったかを判定する。
 *
 * ドラッグの最中に読み直しが返り、ほかで消された項目や足された項目があっても、
 * 両方にある項目だけを比べる。動かしていない並びを、保存しないようにするため。
 *
 * @param id 動かした項目の ID。
 * @param before ドラッグを始めたときの順の ID。
 * @param after 置いたときの順の ID。
 * @returns 動かした項目が両方の並びにあり、両方にある項目の順が違うなら true。
 */
export function hasDragMoved(
  id: string,
  before: readonly string[],
  after: readonly string[],
): boolean {
  if (!before.includes(id) || !after.includes(id)) return false;
  const kept = before.filter((other) => after.includes(other));
  const placed = after.filter((other) => before.includes(other));
  return kept.some((other, index) => other !== placed[index]);
}

/**
 * 並べ替えのキー(⌥+↑ / ⌥+↓、Apple 以外は Alt)なら、動かす向きを返す。
 *
 * 押しっぱなしの繰り返しも受ける。続けて動かせるようにするため。
 *
 * @param event キーイベント。
 * @returns 上へなら -1、下へなら 1。並べ替えのキーでなければ undefined。
 */
export function reorderStep(
  event: Pick<
    KeyboardEvent,
    "key" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey"
  >,
): -1 | 1 | undefined {
  if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
    return undefined;
  }
  if (event.key === "ArrowUp") return -1;
  if (event.key === "ArrowDown") return 1;
  return undefined;
}

/**
 * 押したポインターで、行のドラッグを始めるかを判定する。
 *
 * マウスの左ボタンだけで始める。タッチでは、払うとスクロールし、触れると開くままにするため。
 * 修飾キーを押しながらでは始めない。⌘ + クリックで新しいタブに開く操作を残すため。
 *
 * @param event ポインターのイベント。
 */
export function startsReorderDrag(
  event: Pick<
    PointerEvent,
    "pointerType" | "button" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey"
  >,
): boolean {
  return (
    event.pointerType === "mouse" &&
    event.button === 0 &&
    !event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey
  );
}

// motion がドラッグを始める距離(px)。PanSession の `distanceThreshold` の既定値と合わせる。
const DRAG_THRESHOLD = 3;

/**
 * 押した位置から離した位置までが、ドラッグの始まる距離に達したかを判定する。
 *
 * 達していれば、motion はドラッグを始める。
 * 動かし始めた直後に離すと、ドラッグの始まりがクリックより後になることがあるので、クリックの側でも距離を見る。
 *
 * @param from 押した位置。
 * @param to 離した位置。
 * @returns 2点の距離が3px以上なら true。
 */
export function movedBeyondDragThreshold(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
}

/**
 * 行のリンクに結び付ける、並べ替えの操作の説明。
 *
 * @param apple Apple の機器なら true。
 * @returns 修飾キーの名前を入れた文。
 */
export function reorderHint(apple: boolean): string {
  return `${apple ? "⌥" : "Alt"} と上下の矢印で並び順を変えられます。`;
}

/**
 * 動かしたことを読み上げる文。
 *
 * @param rank 動かした後の順位。1 から数える。
 * @returns 読み上げる文。
 */
export function movedAnnouncement(rank: number): string {
  return `${rank}番目に動かしました。`;
}

/**
 * 並べ替えの保存に失敗したときの文。
 *
 * @param reason 失敗の理由。`conflict` は、動かした項目か直前の項目が、ほかで消されていたこと。
 * @returns エラーのトーストの文。
 */
export function reorderFailureMessage(
  reason: "conflict" | "network" | "server",
): string {
  return reason === "conflict"
    ? "一覧が変わっていたため並べ替えを保存できませんでした。"
    : "並べ替えを保存できませんでした。もう一度お試しください。";
}
