import type {
  FilterChoiceField,
  FilterDayField,
  FilterField,
  FilterFlagField,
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

/** メニューと面の、保存したフィルターの並びの見出し。 */
export const SAVED_FILTERS_TEXT = "保存したフィルター";

/** メニューと面の、条件の並びの見出し。 */
export const CONDITIONS_TEXT = "条件で絞り込む";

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
    "caution",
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
  | { readonly kind: "root" | "more" | "manage" }
  | { readonly kind: "choice"; readonly field: FilterChoiceField }
  | { readonly kind: "days"; readonly field: FilterDayField }
  | { readonly kind: "form"; readonly page: FilterFormPage }
  | { readonly kind: "flag"; readonly field: FilterFlagField };

/**
 * 広い幅で、欄を出すダイアログの見出し。面と違い、前の段が見えないので、何をするかまで言う。
 *
 * @param page 出す段。
 */
export function filterFormTitle(page: FilterFormPage): string {
  const title = filterPageTitle(page);
  return page === "save" || page === "rename" ? title : `${title}で絞り込む`;
}

/** 段ごとの中身。 */
export const FILTER_PAGE_BODIES: Readonly<Record<FilterPage, FilterPageBody>> =
  {
    root: { kind: "root" },
    more: { kind: "more" },
    manage: { kind: "manage" },
    kind: { kind: "choice", field: "kind" },
    product: { kind: "choice", field: "product" },
    status: { kind: "choice", field: "status" },
    source: { kind: "choice", field: "source" },
    caution: { kind: "choice", field: "caution" },
    documents: { kind: "choice", field: "documents" },
    repository: { kind: "choice", field: "repository" },
    finished: { kind: "days", field: "finished" },
    created: { kind: "days", field: "created" },
    "finished-period": { kind: "form", page: "finished-period" },
    "created-period": { kind: "form", page: "created-period" },
    title: { kind: "form", page: "title" },
    cost: { kind: "form", page: "cost" },
    save: { kind: "form", page: "save" },
    rename: { kind: "form", page: "rename" },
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
  ["manage", SAVED_FILTERS_TEXT],
  ["save", "フィルターを保存"],
  ["rename", "名前を変更"],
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

/**
 * 欄で決める段。広い幅では、ダイアログに出す。
 *
 * - `…-period`: 期間を選ぶカレンダー
 * - `save`: 今の条件に名前を付けて保存する
 * - `rename`: 保存したフィルターの名前を変える
 */
export type FilterFormPage =
  "title" | "cost" | "finished-period" | "created-period" | "save" | "rename";

/** フィルターの面で、開いている段。`root` は最初の段、`more` は「その他」、`manage` は、保存したフィルターの操作。 */
export type FilterPage =
  "root" | "more" | "manage" | FilterFormPage | FilterField;
