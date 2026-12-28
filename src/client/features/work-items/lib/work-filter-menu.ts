import type {
  FilterChoiceField,
  FilterDayField,
  FilterField,
  FilterFlagField,
  FilterFormField,
  WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import {
  FILTER_FIELD_LABELS,
  type FilterNamedField,
  filterOptionsOf,
} from "@/client/features/work-items/lib/work-filter-text";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import type { ListView } from "@/client/lib/list-paths";

/** メニューに並べる条件。 */
export type FilterMenu = {
  /** 先に出す条件。 */
  readonly first: readonly FilterNamedField[];
  /** 「その他」に入れる条件。 */
  readonly more: readonly FilterNamedField[];
};

/** 「その他」に並べる、はいかいいえの条件。 */
export const FILTER_MENU_FLAGS = [
  "issue",
  "split",
  "caused_bug",
  "failed",
  "image",
  "recording",
  "routine",
] as const satisfies readonly FilterFlagField[];

/**
 * 「その他」で、入れるとどちらの値になるか。逆の値は、札から選べる。
 *
 * レビューと監査は、除くほうを出す。それだけを見るなら、種別と追加元で選べるためである。
 *
 * @param field 条件の名前。
 */
export function offeredFlag(field: FilterFlagField): boolean {
  return field !== "routine";
}

/**
 * 画面ごとに、メニューに並べる条件を決める。
 *
 * 終わっていないタスクに終了日はないので、一覧では登録日を先に出す。
 * プロダクトのページのプロダクトのように、選んでも変わらない条件は出さない。
 *
 * @param input `inProduct` は、プロダクトのページか。`products` は、選べるプロダクト。
 */
export function filterMenuOf({
  view,
  inProduct,
  products,
  filter,
}: {
  readonly view: ListView;
  readonly inProduct: boolean;
  readonly products: readonly ProductOption[];
  readonly filter: WorkFilter;
}): FilterMenu {
  // 選んである条件は、いつも出す。変えられなくなるためである。
  const shows = (field: FilterNamedField): boolean => {
    if (filter.some((one) => one.field === field)) return true;
    if (field === "product") return !inProduct && products.length > 0;
    if (field === "repository") {
      return filterOptionsOf(field, { filter, products, view }).length > 1;
    }
    return true;
  };
  const first: readonly FilterNamedField[] = [
    "kind",
    "product",
    "status",
    "source",
    "risk",
    view === "history" ? "finished" : "created",
  ];
  const more: readonly FilterNamedField[] = [
    "repository",
    "title",
    ...(view === "history" ? (["created"] as const) : []),
    "documents",
    "cost",
  ];
  return { first: first.filter(shows), more: more.filter(shows) };
}

/** フィルターの面の、段の中身。 */
export type FilterPageBody =
  | { readonly kind: "root" | "more" }
  | { readonly kind: "choice"; readonly field: FilterChoiceField }
  | { readonly kind: "days"; readonly field: FilterDayField }
  | { readonly kind: "form"; readonly field: FilterFormField }
  | { readonly kind: "flag"; readonly field: FilterFlagField };

/** 段ごとの中身。 */
export const FILTER_PAGE_BODIES: Readonly<Record<FilterPage, FilterPageBody>> =
  {
    root: { kind: "root" },
    more: { kind: "more" },
    kind: { kind: "choice", field: "kind" },
    product: { kind: "choice", field: "product" },
    status: { kind: "choice", field: "status" },
    source: { kind: "choice", field: "source" },
    risk: { kind: "choice", field: "risk" },
    documents: { kind: "choice", field: "documents" },
    repository: { kind: "choice", field: "repository" },
    finished: { kind: "days", field: "finished" },
    created: { kind: "days", field: "created" },
    "finished-period": { kind: "form", field: "finished" },
    "created-period": { kind: "form", field: "created" },
    title: { kind: "form", field: "title" },
    cost: { kind: "form", field: "cost" },
    routine: { kind: "flag", field: "routine" },
    issue: { kind: "flag", field: "issue" },
    split: { kind: "flag", field: "split" },
    caused_bug: { kind: "flag", field: "caused_bug" },
    failed: { kind: "flag", field: "failed" },
    image: { kind: "flag", field: "image" },
    recording: { kind: "flag", field: "recording" },
  };

const PAGE_TITLES: ReadonlyMap<string, string> = new Map([
  ...Object.entries(FILTER_FIELD_LABELS),
  ["root", "絞り込む"],
  ["more", "その他"],
  ["finished-period", FILTER_FIELD_LABELS.finished],
  ["created-period", FILTER_FIELD_LABELS.created],
]);

/**
 * フィルターの面の、段の見出し。
 *
 * @param page 開いている段。
 */
export function filterPageTitle(page: FilterPage): string {
  // はいかいいえの条件は、値の文だけで分かるので、名前を持たない。
  return PAGE_TITLES.get(page) ?? "条件";
}

/** フィルターの面で、開いている段。`root` は最初の段、`more` は「その他」、`…-period` は、期間を選ぶカレンダー。 */
export type FilterPage =
  "root" | "more" | "finished-period" | "created-period" | FilterField;
