import { z } from "zod";

import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import { SEARCH_MAX_LENGTH } from "@/shared/server-limits";
import {
  DELETED_PRODUCT_TEXT,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";

// プロダクトの「未定」を選ぶ値。URL と API が、同じ値を使う。
const NO_PRODUCT = "none";

/** 統計の絞り込み。値は、URL と API の問い合わせと同じ形である。省いた側では絞らない。 */
export type StatsScope = {
  /** プロダクトの ID か、`none`(未定)。 */
  readonly product?: string | undefined;
  /** リポジトリの `owner/name`。 */
  readonly repository?: string | undefined;
};

/**
 * 統計の画面が受け取る、生きているプロダクト。作った順に並ぶ。
 *
 * app が、ルートの loader が読む一覧から props で渡す。機能どうしの import を避けるため、形はこの機能が持つ。
 */
export type StatsProduct = {
  readonly id: string;
  readonly name: string;
  /** 登録したリポジトリの `owner/name`。 */
  readonly repositories: readonly string[];
};

// 受ける形は、API(`scopedMetricsQuery`)と同じである。違うと、画面では選べているのに、数字が 400 で読めなくなる。
const productValue = z.union([z.uuid(), z.literal(NO_PRODUCT)]);
const repositoryValue = z.string().min(1).max(SEARCH_MAX_LENGTH);

/**
 * URL の問い合わせを、絞り込みとして読む。
 *
 * @param search 読んだ問い合わせ。
 * @returns 絞り込み。API が断る値は、外して undefined にする。キーは、いつも返す(`readStatsSearch` と同じ理由)。
 */
export function readStatsScope(search: Record<string, unknown>): StatsScope {
  return {
    product: productValue.safeParse(search["product"]).data,
    repository: repositoryValue.safeParse(search["repository"]).data,
  };
}

/**
 * 絞り込んでいるかを返す。
 *
 * @param scope 絞り込み。
 */
export function isScoped(scope: StatsScope): boolean {
  return scope.product !== undefined || scope.repository !== undefined;
}

/** 絞り込みの効かない数字に添える言葉。 */
export const FACTORY_WIDE_TEXT = "ファクトリー全体";

// 絞り込みの効かない数字。どちらも、プロダクトとリポジトリを記録していない。
const FACTORY_WIDE_METRICS: ReadonlySet<TrendMetricId> = new Set([
  "internalErrors",
  "unexpectedStops",
]);

/**
 * 数字に添える、ファクトリー全体の数字であることの言葉を決める。
 *
 * @param id 数の鍵。
 * @param scope 数字と一緒に届いた絞り込み。
 * @returns 絞り込んでいて、その数字に絞り込みが効かないときだけ `FACTORY_WIDE_TEXT`。ほかは undefined。
 */
export function factoryWideNote(
  id: TrendMetricId,
  scope: StatsScope,
): typeof FACTORY_WIDE_TEXT | undefined {
  return isScoped(scope) && FACTORY_WIDE_METRICS.has(id)
    ? FACTORY_WIDE_TEXT
    : undefined;
}

/** 選択欄の選択肢の1つ。`value` は絞り込みの値で、undefined は絞らないことを表す。 */
export type ScopeOption = {
  readonly value: string | undefined;
  readonly label: string;
};

const NO_OPTIONS: readonly ScopeOption[] = [];

/**
 * プロダクトの選択肢を決める。作った順に並べ、最後に「未定」を置く。
 *
 * 選んである値は、一覧になくても残す。外すと、全体の数字が選ばれているように見えるためである。
 *
 * @param products 生きているプロダクト。一度も読めていなければ undefined。
 * @param chosen 選んである値。
 * @returns 選択肢。選べるプロダクトも、選んである値もなければ、空(欄を出さない)。
 */
export function productOptions(
  products: readonly StatsProduct[] | undefined,
  chosen: string | undefined,
): readonly ScopeOption[] {
  const listed = (products ?? []).map(({ id, name }) => ({
    value: id,
    label: name,
  }));
  if (listed.length === 0 && chosen === undefined) return NO_OPTIONS;
  const isGone =
    chosen !== undefined &&
    chosen !== NO_PRODUCT &&
    !listed.some(({ value }) => value === chosen);
  // 一覧を読めていないときは、消したとは言えない。
  const goneLabel =
    products === undefined ? "名前を読めないプロダクト" : DELETED_PRODUCT_TEXT;
  return [
    { value: undefined, label: "すべてのプロダクト" },
    ...listed,
    ...(isGone ? [{ value: chosen, label: goneLabel }] : []),
    { value: NO_PRODUCT, label: UNDECIDED_TEXT },
  ];
}

/**
 * リポジトリの選択肢を決める。登録中のものと記録にあるものを合わせて、名前の順に並べる。
 *
 * @param products 生きているプロダクト。一度も読めていなければ undefined。
 * @param recorded 実行の記録にあるリポジトリ。まだ読めていないときと、読めなかったときは undefined。
 * @param chosen 選んである値。一覧になくても残す。
 * @returns 選択肢。選べるリポジトリも、選んである値もなければ、空(欄を出さない)。
 */
export function repositoryOptions(
  products: readonly StatsProduct[] | undefined,
  recorded: readonly string[] | undefined,
  chosen: string | undefined,
): readonly ScopeOption[] {
  const names = new Set([
    ...(products ?? []).flatMap(({ repositories }) => repositories),
    ...(recorded ?? []),
    ...(chosen === undefined ? [] : [chosen]),
  ]);
  if (names.size === 0) return NO_OPTIONS;
  return [
    { value: undefined, label: "すべてのリポジトリ" },
    ...[...names].toSorted().map((name) => ({ value: name, label: name })),
  ];
}

/**
 * 選択肢の値を、選択欄の部品に渡す文字にする。
 *
 * 絞らないことも、空でない文字にする。部品が、空の文字を断るためである。
 * ほかの値には印を付け、どんな名前のリポジトリとも重ならないようにする。
 *
 * @param value 選択肢の値。
 */
export function scopeOptionKey(value: string | undefined): string {
  return value === undefined ? "all" : `only:${value}`;
}

/**
 * 選択欄の値の変わりを、絞り込みの値の変わりとして渡す関数を作る。
 *
 * @param options 選択欄に並べた選択肢。
 * @param onChange 絞り込みの値が替わったときに呼ぶ関数。
 * @returns 選択欄の値(`scopeOptionKey` の文字)を受け取る関数。選択肢にない値は、何もしない。
 */
export function scopeChangeHandler(
  options: readonly ScopeOption[],
  onChange: (value: string | undefined) => void,
): (key: string) => void {
  return (key) => {
    const option = options.find(({ value }) => scopeOptionKey(value) === key);
    if (option !== undefined) onChange(option.value);
  };
}
