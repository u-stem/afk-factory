import type { FlowPattern } from "@/server/domain/flow-pattern";
import { routesPattern, type WorkItem } from "@/server/domain/work-item";

/**
 * ファクトリーが、着手の前に項目の文から選んでよいパターン。
 *
 * 実装の流れの項目が選べるパターン(`patternChoicesOf`)の一部である。設計を足すかは、ここで決めない。
 */
export const ROUTED_PATTERNS = [
  "implementation",
  "requirements_first",
] as const satisfies readonly FlowPattern[];

export type RoutedPattern = (typeof ROUTED_PATTERNS)[number];

/**
 * 項目が、着手の前に、ファクトリーによるパターンの判断を待っているかを答える。
 *
 * 次のすべてに当たるときだけ、真である。
 * - ファクトリーにパターンを選ばせられる項目である(`routesPattern`)
 * - 状態が、待機中である
 * - パターンを、誰も選んでいない(パターンも、選んだものも null である)
 * - 今の文について、まだ判断を試みていない(`patternJudgedAt` が `updatedAt` と違う)
 *
 * 判断の印(`patternJudgedAt`)は、試みた時点の `updatedAt` を写す。文が変わると `updatedAt` が進み、印と食い違うので、また真になる。
 *
 * @param item 項目の入口、種別、状態、パターンと、その選び手と、判断の印と、更新日時。
 */
export function needsPatternJudgement(
  item: Pick<
    WorkItem,
    | "source"
    | "kind"
    | "status"
    | "pattern"
    | "patternChosenBy"
    | "patternJudgedAt"
    | "updatedAt"
  >,
): boolean {
  return (
    routesPattern(item) &&
    item.status === "todo" &&
    (item.pattern ?? null) === null &&
    (item.patternChosenBy ?? null) === null &&
    item.patternJudgedAt?.getTime() !== item.updatedAt.getTime()
  );
}
