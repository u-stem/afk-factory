import type { WorkItemStatus } from "@/shared/api-types";

/** 未完了の一覧の区切り。 */
export type SectionId =
  "failed" | "in_review" | "paused" | "running" | "todo" | "on_hold";

/**
 * 区切りの並び。人の出番の順で、人が手を付けるもの(失敗、確認待ち、一時停止)を上に、ファクトリーに任せたもの(進行中、待機中)を下に置く。
 * 保留は、人が手を付ける必要もファクトリーが進める予定もないので、いちばん下に置く。
 *
 * 一時停止は、再開するか中止するかを人が決めるまで進まないので、進行中より上に置く。
 */
export const SECTION_ORDER = [
  "failed",
  "in_review",
  "paused",
  "running",
  "todo",
  "on_hold",
] as const satisfies readonly SectionId[];

/**
 * 区切りの見出しの横に添える、並びの意味。ない区切りは添えない。
 * 画面の一覧と、`afkctl list` が、同じ文を出す。
 */
export const SECTION_NOTES: Partial<Record<SectionId, string>> = {
  todo: "上から順に着手します",
  on_hold: "着手されません",
};

// 終わった項目(完了と中止)は、未完了の一覧の区切りに入れない。完了の表示に並ぶため。
const SECTION_OF = {
  failed: "failed",
  in_review: "in_review",
  paused: "paused",
  running: "running",
  todo: "todo",
  on_hold: "on_hold",
  done: undefined,
  canceled: undefined,
} as const satisfies Record<WorkItemStatus, SectionId | undefined>;

/**
 * 項目が終わっている(完了か中止)かを答える。終わった項目は、未完了ではなく完了の表示に並ぶ。
 *
 * @param status 項目の状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return SECTION_OF[status] === undefined;
}

/**
 * 未完了の作業項目を、状態の区切りに分ける。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
 * 終わった項目は、どの区切りにも入れない。
 *
 * @param items 一覧の並び順の項目。
 * @returns 区切りと、その中の項目。各区切りの中は、一覧の並び順のまま。
 */
export function groupWorkItems<T extends { readonly status: WorkItemStatus }>(
  items: readonly T[],
): readonly { readonly id: SectionId; readonly items: readonly T[] }[] {
  return SECTION_ORDER.flatMap((id) => {
    const inSection = items.filter((item) => SECTION_OF[item.status] === id);
    return inSection.length === 0 ? [] : [{ id, items: inSection }];
  });
}
