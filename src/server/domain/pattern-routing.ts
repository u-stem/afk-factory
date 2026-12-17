import type { FlowPattern } from "@/server/domain/flow-pattern";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  flowOf,
  type WorkItem,
  type WorkItemSource,
} from "@/server/domain/work-item";

/**
 * パターンを選んだもの。
 *
 * - `human`: 人。画面か CLI で、パターンを選んだ(既定のパターンを選んだときも含む)
 * - `factory`: ファクトリー。着手の前に、項目の文から、パターンを決めた
 *
 * 選んだものがなければ null で、パターンは誰も選んでいない。
 */
export const PATTERN_CHOOSERS = ["human", "factory"] as const;

export type PatternChooser = (typeof PATTERN_CHOOSERS)[number];

/**
 * 値が `PatternChooser` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isPatternChooser(value: string): value is PatternChooser {
  return isOneOf(PATTERN_CHOOSERS, value);
}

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

/** ファクトリーが、着手の前にパターンを選ぶ項目の入口。人が書いた文を、そのまま受け取る入口だけである。 */
export const ROUTED_SOURCES = [
  "github_issue",
] as const satisfies readonly WorkItemSource[];

/**
 * 項目の文を読んで分かったこと。パターンの選び方は、ここから決まる。
 *
 * - `openDecisions`: 決めていないことが、文に残っている
 * - `unclearDoneCondition`: 何をもって終わりとするかが、文から読み取れない
 */
export type PatternFindings = {
  readonly openDecisions: boolean;
  readonly unclearDoneCondition: boolean;
};

/**
 * 項目の文から分かったことで、パターンを選ぶ。
 *
 * どちらかがあれば、実装の前に要件を書かせて、人が確かめる。どちらもなければ、そのまま実装する。
 *
 * @param findings 項目の文から分かったこと。
 */
export function routeOf(findings: PatternFindings): RoutedPattern {
  return findings.openDecisions || findings.unclearDoneCondition
    ? "requirements_first"
    : "implementation";
}

/**
 * 項目が、着手の前に、ファクトリーによるパターンの判断を待っているかを答える。
 *
 * 次のすべてに当たるときだけ、真である。
 * - 入口が、パターンを選ぶ入口(`ROUTED_SOURCES`)である
 * - 種別が、実装の流れである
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
    isOneOf(ROUTED_SOURCES, item.source) &&
    flowOf(item.kind) === "implementation" &&
    item.status === "todo" &&
    (item.pattern ?? null) === null &&
    (item.patternChosenBy ?? null) === null &&
    item.patternJudgedAt?.getTime() !== item.updatedAt.getTime()
  );
}
