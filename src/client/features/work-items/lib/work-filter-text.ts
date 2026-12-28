import {
  choiceIn,
  FILTER_DOCUMENTS,
  FILTER_KINDS,
  FILTER_RISKS,
  FILTER_SOURCES,
  FILTER_STATUSES,
  type FilterChoiceField,
  type FilterCondition,
  type FilterField,
  type FilterFlagField,
  isSameFilter,
  WORK_ONLY,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import type { ListView } from "@/client/lib/list-paths";
import { formatDate } from "@/shared/date-format";
import { RISK_LABEL, RISK_TIER_LABELS } from "@/shared/risk-tier-text";
import { sourceLabel } from "@/shared/source-label";
import {
  ATTRIBUTE_LABELS,
  FIELD_LABELS,
  FLOW_FIELD_LABEL,
  KIND_LABELS,
  PRE_IMPLEMENTATION_LABELS,
  STATUS_LABELS,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";

/** はいかいいえの条件を除く、条件の名前。 */
export type FilterNamedField = Exclude<FilterField, FilterFlagField>;

/** 条件の見出し。詳細の属性にもあるものは、同じ言葉にする。 */
export const FILTER_FIELD_LABELS = {
  kind: ATTRIBUTE_LABELS.kind,
  product: ATTRIBUTE_LABELS.product,
  status: ATTRIBUTE_LABELS.status,
  source: ATTRIBUTE_LABELS.source,
  risk: RISK_LABEL,
  documents: FLOW_FIELD_LABEL,
  repository: ATTRIBUTE_LABELS.repository,
  finished: "終了日",
  created: "登録日",
  title: FIELD_LABELS.title,
  cost: "費用",
} as const satisfies Record<FilterNamedField, string>;

/** はいかいいえの条件の、値ごとの言葉。見出しを付けないので、これだけで読める文にする。 */
export const FILTER_FLAG_TEXTS = {
  routine: { yes: "レビューと監査だけ", no: "レビューと監査を除く" },
  issue: { yes: "元の Issue がある", no: "元の Issue がない" },
  split: { yes: "サブタスクに分けた", no: "サブタスクに分けていない" },
  caused_bug: { yes: "不具合の原因になった", no: "不具合の原因になっていない" },
  failed: { yes: "失敗したことがある", no: "失敗したことがない" },
  image: { yes: "画像がある", no: "画像がない" },
  recording: { yes: "録画がある", no: "録画がない" },
} as const satisfies Record<
  FilterFlagField,
  { readonly yes: string; readonly no: string }
>;

/** 「選んだもの以外」にする選択肢の名前。 */
export const FILTER_EXCEPT_TEXT = "選んだもの以外";

/** 日の条件で、カレンダーから期間を選ぶ選択肢の名前。 */
export const FILTER_PERIOD_TEXT = "期間を選ぶ";

/** 日の条件の、先に選べる日数。今日を含めて数える。 */
export const FILTER_WITHIN_DAYS = [1, 7, 30, 90] as const;

// 札に名前を並べる値の数。続きは、数だけを言う。
const SHOWN_NAMES = 2;

type Names = ReadonlyMap<string | null, string>;

// 値の名前。並びは、メニューに出す順である。
const FIXED_NAMES: Readonly<
  Record<Exclude<FilterChoiceField, "product" | "repository">, Names>
> = {
  kind: new Map(FILTER_KINDS.map((kind) => [kind, KIND_LABELS[kind]])),
  status: new Map(
    FILTER_STATUSES.map((status) => [status, STATUS_LABELS[status]]),
  ),
  // 画面から足したことは、詳細では言わない(`sourceLabel`)。ここではほかの入口と並べるので、名前が要る。
  source: new Map(
    FILTER_SOURCES.map((source) => [source, sourceLabel(source) ?? "画面"]),
  ),
  risk: new Map(
    FILTER_RISKS.map((risk) => [
      risk,
      risk === "none" ? "記録なし" : RISK_TIER_LABELS[risk],
    ]),
  ),
  documents: new Map(
    FILTER_DOCUMENTS.map((document) => [
      document,
      document === "none"
        ? "どちらもなし"
        : PRE_IMPLEMENTATION_LABELS[document],
    ]),
  ),
};

function namesOf(
  field: FilterChoiceField,
  products: readonly ProductOption[],
): Names {
  if (field === "product") {
    return new Map([
      ...products.map(({ id, name }) => [id, name] as const),
      [null, UNDECIDED_TEXT] as const,
    ]);
  }
  if (field === "repository") {
    const repositories = new Set(products.flatMap((one) => one.repositories));
    return new Map(
      [...repositories].toSorted().map((name) => [name, name] as const),
    );
  }
  return FIXED_NAMES[field];
}

// 一覧にない値の名前。保存した条件や古い URL には、消したプロダクトと、外したリポジトリが残る。
function goneName(field: FilterChoiceField, value: string | null): string {
  return field === "product" ? "削除したプロダクト" : String(value);
}

const FINISHED_STATUSES: ReadonlySet<string | null> = new Set([
  "done",
  "canceled",
]);

/** 値を並べて選ぶ条件の、選択肢の1つ。同じ名前の値(2つの「確認待ち」)は、1つにまとめる。 */
export type FilterOption = {
  readonly label: string;
  readonly values: readonly (string | null)[];
};

/**
 * 値を並べて選ぶ条件の、選択肢を決める。
 *
 * 状態は、その画面に並ぶものだけにする。選んである値は、画面に並ばなくても出す。外せなくなるためである。
 *
 * @param field 条件の名前。
 * @param input `filter` は今の条件。`products` は、選べるプロダクト。プロダクトのページでは、そのプロダクトだけを渡す。
 */
export function filterOptionsOf(
  field: FilterChoiceField,
  {
    filter,
    products,
    view,
  }: {
    readonly filter: WorkFilter;
    readonly products: readonly ProductOption[];
    readonly view: ListView;
  },
): readonly FilterOption[] {
  const names = namesOf(field, products);
  const chosen = choiceIn(filter, field).values;
  const offered = [...names.keys()].filter(
    (value) =>
      field !== "status" ||
      chosen.includes(value) ||
      FINISHED_STATUSES.has(value) === (view === "history"),
  );
  const gone = chosen.filter((value) => !names.has(value));
  return groupByName([...offered, ...gone], field, names);
}

function groupByName(
  values: readonly (string | null)[],
  field: FilterChoiceField,
  names: Names,
): readonly FilterOption[] {
  const groups = Map.groupBy(
    values,
    (value) => names.get(value) ?? goneName(field, value),
  );
  return [...groups].map(([label, grouped]) => ({ label, values: grouped }));
}

/** 札と、メニューの行に出す、条件の文。 */
export type ConditionText = {
  /** 条件の見出し。はいかいいえの条件は、文だけで分かるので undefined。 */
  readonly name: string | undefined;
  readonly value: string;
};

/**
 * 条件を、文にする。
 *
 * @param condition 条件。
 * @param products プロダクトの名前を引く一覧。
 * @param now 今の時刻。日付に年を添えるかを決めるのに使う。
 */
export function conditionText(
  condition: FilterCondition,
  products: readonly ProductOption[],
  now: Date,
): ConditionText {
  if ("is" in condition) {
    const { yes, no } = FILTER_FLAG_TEXTS[condition.field];
    return { name: undefined, value: condition.is ? yes : no };
  }
  return {
    name: FILTER_FIELD_LABELS[condition.field],
    value: valueText(condition, products, now),
  };
}

function valueText(
  condition: Exclude<FilterCondition, { is: boolean }>,
  products: readonly ProductOption[],
  now: Date,
): string {
  if ("values" in condition) {
    const names = groupByName(
      condition.values,
      condition.field,
      namesOf(condition.field, products),
    ).map(({ label }) => label);
    const rest = names.length - SHOWN_NAMES;
    const listed = names.slice(0, SHOWN_NAMES).join("、");
    const text = rest > 0 ? `${listed} ほか${rest}つ` : listed;
    return condition.not === true ? `${text} 以外` : text;
  }
  if (condition.field === "title") return `「${condition.text}」`;
  if (condition.field === "cost") {
    return rangeText(
      condition.min === undefined ? undefined : `$${condition.min}`,
      condition.max === undefined ? undefined : `$${condition.max}`,
      ["以上", "以下"],
    );
  }
  return condition.within === undefined
    ? rangeText(
        condition.since && dayText(condition.since, now),
        condition.until && dayText(condition.until, now),
        ["から", "まで"],
      )
    : withinText(condition.within);
}

// 下と上の端を、1つの文にする。片方しかなければ、向きの言葉を添える。
function rangeText(
  from: string | undefined,
  to: string | undefined,
  [after, before]: readonly [string, string],
): string {
  if (from !== undefined && to !== undefined) {
    return from === to ? from : `${from}〜${to}`;
  }
  return [from && `${from} ${after}`, to && `${to} ${before}`].join("");
}

function dayText(day: string, now: Date): string {
  return formatDate(new Date(`${day}T00:00:00+09:00`), now, "Asia/Tokyo");
}

/**
 * 「N日以内」の言葉。
 *
 * @param days 今日を含めた日数。
 */
export function withinText(days: number): string {
  return days === 1 ? "今日" : `${days}日以内`;
}

/**
 * 見出しの下に、条件を並べるかを決める。名前だけで分かる「作業」と「すべて」では、並べない。
 *
 * @param filter 今の条件。
 */
export function showsConditions(filter: WorkFilter): boolean {
  return filter.length > 0 && !isSameFilter(filter, WORK_ONLY);
}

/** 条件に当たるタスクがないときの文。 */
export const NO_MATCH_TEXT = "条件に合うタスクはありません。";

/** 絞っていないときの名前。履歴の初めは「作業」なので、絞らないことにも名前が要る。 */
export const ALL_FILTER_NAME = "すべて";

/** 「作業」の名前。 */
export const WORK_FILTER_NAME = "作業";

/**
 * 入口のボタンに出す、今の絞り方の名前。
 *
 * @param filter 今の条件。
 * @param view 画面。
 * @param savedName 今の条件のままの、保存したフィルターの名前。なければ undefined。
 */
export function filterButtonText(
  filter: WorkFilter,
  view: ListView,
  savedName: string | undefined,
): string {
  if (savedName !== undefined) return savedName;
  if (filter.length === 0)
    return view === "history" ? ALL_FILTER_NAME : "絞り込む";
  return isSameFilter(filter, WORK_ONLY) ? WORK_FILTER_NAME : "絞り込み中";
}
