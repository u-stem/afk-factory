/** 振り直す前の1行。並び順、ID の順に渡す(一覧と同じ順)。 */
export type OrderedRow = {
  readonly id: string;
  readonly position: number;
  /** 削除の印が付いているか。 */
  readonly deleted: boolean;
};

/** 並び順を書き換える1行。 */
type PositionChange = {
  readonly id: string;
  readonly position: number;
};

/**
 * 並べ替えの計画。
 *
 * `not_found` は動かすタスクがないか消してあること、`anchor_not_found` は直前に置くタスクがないか消してあることを表す。
 */
export type MovePlan =
  | { readonly ok: true; readonly changes: readonly PositionChange[] }
  | { readonly ok: false; readonly reason: "not_found" | "anchor_not_found" };

// 生きている行と、そのすぐ下に続く消した行を、1つの塊にする。
// 先頭の生きている行より上にある消した行は、先頭の塊になる。先頭が消した行の塊は、これだけである。
function groupRows(rows: readonly OrderedRow[]): OrderedRow[][] {
  const groups: OrderedRow[][] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (row.deleted && last !== undefined) last.push(row);
    else groups.push([row]);
  }
  return groups;
}

// 生きている `id` の行が率いる塊か。
function leads(group: readonly OrderedRow[], id: string): boolean {
  return group[0]?.id === id && group[0]?.deleted === false;
}

// 先頭へ動かすときの差し込み先。先頭の消した行の塊は、付く先がないので先頭に残す。
function firstSlot(groups: readonly (readonly OrderedRow[])[]): number {
  return groups[0]?.[0]?.deleted === true ? 1 : 0;
}

function slotAfter(
  groups: readonly (readonly OrderedRow[])[],
  afterId: string,
): number | undefined {
  const index = groups.findIndex((group) => leads(group, afterId));
  return index === -1 ? undefined : index + 1;
}

/**
 * タスクを `afterId` のタスクの直後へ動かし、全件の並び順を 0 から振り直す計画を立てる。
 *
 * 消した行は、すぐ上にある生きている行に付いて、一緒に動く。
 * そのため、動かしても、どの消した行も付いている先が変わらない。
 * 消した行を戻すと、付いていた生きている行の直後に入る。
 * 先頭へ動かすときは、先頭の消した行の塊の直後に入る。
 * 動かすタスクがないか消してあれば `not_found`、直前に置くタスクがないか消してあれば `anchor_not_found` を返す。
 * 両方に当たるときは `not_found` を優先する。
 *
 * @param rows 消した行も含む全件。並び順、ID の順に並べる。
 * @param id 動かすタスクの ID。
 * @param afterId 直前に置くタスクの ID。null なら先頭へ動かす。
 * @returns 並び順が変わる行だけを、新しい順に並べた計画か、動かせない理由。
 */
export function planMove(
  rows: readonly OrderedRow[],
  id: string,
  afterId: string | null,
): MovePlan {
  const groups = groupRows(rows);
  const from = groups.findIndex((group) => leads(group, id));
  if (from === -1) return { ok: false, reason: "not_found" };
  const moving = groups.splice(from, 1).flat();
  // 自分自身の後ろは、抜いた後の塊から探すので見つからず、`anchor_not_found` になる。
  const to = afterId === null ? firstSlot(groups) : slotAfter(groups, afterId);
  if (to === undefined) return { ok: false, reason: "anchor_not_found" };
  groups.splice(to, 0, moving);
  const changes = groups
    .flat()
    .flatMap((row, position) =>
      row.position === position ? [] : [{ id: row.id, position }],
    );
  return { ok: true, changes };
}
