import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";

/** 一覧の区切り。`finished` は、完了と中止をまとめた「終わった項目」。 */
export type SectionId =
  "failed" | "in_review" | "running" | "todo" | "finished";

// 人の出番の順。人が手を付けるもの(失敗、確認待ち)を上に、手を離れたもの(終わった項目)を下に置く。
const SECTION_ORDER = [
  "failed",
  "in_review",
  "running",
  "todo",
  "finished",
] as const satisfies readonly SectionId[];

const SECTION_OF = {
  failed: "failed",
  in_review: "in_review",
  running: "running",
  todo: "todo",
  done: "finished",
  canceled: "finished",
} as const satisfies Record<WorkItemStatus, SectionId>;

/**
 * 作業項目を、状態の区切りに分ける。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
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
