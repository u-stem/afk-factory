import type { FlowPattern } from "@/server/domain/flow-pattern";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  flowOf,
  type WorkItem,
  type WorkItemSource,
} from "@/server/domain/work-item";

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
 * 項目の文について、エージェントが答える2つの所見。
 *
 * どちらも、登録の前の確かめ(`READINESS_LIMITS`)と同じ基準で答える。同じ文について、2つの判断が食い違わないため。
 */
export type PatternFindings = {
  /** 文が、結果を変える決めごとを開いたままにしていて、まともな既定がない。「決めること」の節に、決まっていない点がある場合も含む。 */
  readonly openDecisions: boolean;
  /** 何ができれば終わりかを、文から推測できない。 */
  readonly unclearDoneCondition: boolean;
};

/**
 * 所見から、項目が通るパターンを決める。
 *
 * どちらかの所見があれば、人が要件を承認してから実装するパターンを選ぶ。
 * どちらもなければ、実装から始める既定のパターンを選ぶ。設計を足すかは、ここで決めない。
 *
 * @param findings エージェントの所見。
 * @returns 選ぶパターン。
 */
export function routeOf(findings: PatternFindings): RoutedPattern {
  return findings.openDecisions || findings.unclearDoneCondition
    ? "requirements_first"
    : "implementation";
}

/**
 * パターンを選ぶ判断(`ROUTED_SOURCES` の項目を、着手の前に読む判断)の限り。
 *
 * 1回の判断が使える金額と時間は、実行の上限とは別に、ここで決める。設定にはしない。
 * 登録の前の確かめ(`READINESS_LIMITS`)と同じ値である。`reasonLength` は、エージェントが書く理由の文の長さで、`--json-schema` の形にも同じ値を書く。
 */
export const PATTERN_ROUTING_LIMITS = {
  /** 1回の判断が使える金額(米ドル)。 */
  budgetUsd: 0.5,
  /** 1回の判断が使える時間(ミリ秒)。 */
  timeoutMs: 90_000,
  /** エージェントが書く理由の文の長さの上限(文字数)。 */
  reasonLength: 200,
} as const;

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
