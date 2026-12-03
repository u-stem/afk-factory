import type { WorkItemStatus } from "@/server/domain/work-item";

/** 次に着手する項目を選ぶときの、1項目分の材料。 */
export type StartCandidate = {
  readonly id: string;
  readonly position: number;
  readonly status: WorkItemStatus;
  /** 実際に使うリポジトリ。決まっていなければ null。 */
  readonly repository: string | null;
};

/**
 * 次に着手する作業項目を選ぶ。
 *
 * 待機中で、リポジトリが決まっていて、`blocked` にない項目のうち、並び順が一番上のものを選ぶ。
 *
 * @param candidates 選ぶ元の項目。並びは問わない。
 * @param blocked 着手してはいけない項目の ID。
 * @returns 選んだ項目の ID。着手できる項目がなければ undefined。
 */
export function nextWorkItem(
  candidates: readonly StartCandidate[],
  blocked: ReadonlySet<string>,
): string | undefined {
  let chosen: StartCandidate | undefined;
  for (const candidate of candidates) {
    const canStart =
      candidate.status === "todo" &&
      candidate.repository !== null &&
      !blocked.has(candidate.id);
    if (
      canStart &&
      (chosen === undefined || candidate.position < chosen.position)
    ) {
      chosen = candidate;
    }
  }
  return chosen?.id;
}
