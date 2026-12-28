import { z } from "zod";

import type { ListView } from "@/client/lib/list-paths";
import type {
  WorkItemKind,
  WorkItemSource,
  WorkItemStatus,
} from "@/shared/api-types";
import type { GateDocument } from "@/shared/gate-document-text";
import type { RiskTierKey } from "@/shared/risk-tier-text";

// 条件の種類と値は、サーバーの `src/server/domain/work-filter.ts` と同じである。層の向きで import できないので、同じ値かを、テストで確かめる。
// 並びは、メニューに出す順にする。

/** 種別の条件の値。 */
export const FILTER_KINDS = [
  "feature",
  "bug",
  "chore",
  "investigation",
  "review",
  "setup",
] as const satisfies readonly WorkItemKind[];

/** 状態の条件の値。 */
export const FILTER_STATUSES = [
  "awaiting_input",
  "in_review",
  "reported",
  "failed",
  "running",
  "awaiting_children",
  "merge_checking",
  "todo",
  "paused",
  "on_hold",
  "done",
  "canceled",
] as const satisfies readonly WorkItemStatus[];

/** 追加元の条件の値。 */
export const FILTER_SOURCES = [
  "ui",
  "phone",
  "cli",
  "mcp",
  "github_issue",
  "github_pull_request",
  "audit",
  "improvement",
  "scheduled_check",
] as const satisfies readonly WorkItemSource[];

/** 危険度の条件の値。`none` は、記録のないこと。 */
export const FILTER_RISKS = [
  "high",
  "medium",
  "low",
  "none",
] as const satisfies readonly (RiskTierKey | "none")[];

/** 流れの条件の値。`none` は、要件も設計も書かせないこと。 */
export const FILTER_DOCUMENTS = [
  "requirements",
  "design",
  "none",
] as const satisfies readonly (GateDocument | "none")[];

/** はいか、いいえかで絞る条件。 */
export const FILTER_FLAGS = [
  "routine",
  "issue",
  "split",
  "caused_bug",
  "failed",
  "image",
  "recording",
] as const;

/** 日で絞る条件。 */
export const FILTER_DAYS = ["finished", "created"] as const;

function choice<Field extends string, Value extends z.ZodType>(
  field: Field,
  value: Value,
) {
  return z.object({
    field: z.literal(field),
    values: z.array(value).min(1).readonly(),
    not: z.literal(true).optional(),
  });
}

const day = z.iso.date();

const conditionSchema = z.discriminatedUnion("field", [
  choice("kind", z.enum(FILTER_KINDS)),
  choice("product", z.uuid().nullable()),
  choice("status", z.enum(FILTER_STATUSES)),
  choice("source", z.enum(FILTER_SOURCES)),
  choice("risk", z.enum(FILTER_RISKS)),
  choice("documents", z.enum(FILTER_DOCUMENTS)),
  choice("repository", z.string().min(1)),
  z
    .object({
      field: z.enum(FILTER_DAYS),
      within: z.number().int().positive().max(3650).optional(),
      since: day.optional(),
      until: day.optional(),
    })
    .refine(({ within, since, until }) =>
      within === undefined
        ? since !== undefined || until !== undefined
        : since === undefined && until === undefined,
    )
    .refine(
      ({ since, until }) =>
        since === undefined || until === undefined || since <= until,
    ),
  z.object({
    field: z.literal("title"),
    text: z.string().trim().min(1).max(200),
  }),
  z
    .object({
      field: z.literal("cost"),
      min: z.number().nonnegative().optional(),
      max: z.number().nonnegative().optional(),
    })
    .refine(({ min, max }) => min !== undefined || max !== undefined)
    .refine(
      ({ min, max }) => min === undefined || max === undefined || min <= max,
    ),
  z.object({ field: z.enum(FILTER_FLAGS), is: z.boolean() }),
]);

/** タスクを絞る条件の1つ。 */
export type FilterCondition = z.infer<typeof conditionSchema>;

/** タスクを絞る条件の並び。すべての条件に当たるタスクを残す。空なら絞らない。 */
export type WorkFilter = readonly FilterCondition[];

export type FilterField = FilterCondition["field"];

/** 値を並べて選ぶ条件の名前。 */
export type FilterChoiceField = Extract<
  FilterCondition,
  { values: unknown }
>["field"];

/** 日で絞る条件の名前。 */
export type FilterDayField = (typeof FILTER_DAYS)[number];

/** 値を打つか、カレンダーから選んで決める条件。メニューの中では選べないので、欄を出す。 */
export type FilterFormField = "title" | "cost" | FilterDayField;

/** はいかいいえの条件の名前。 */
export type FilterFlagField = (typeof FILTER_FLAGS)[number];

/** 「作業」。レビューと監査を除く。ファクトリーが足したタスクで、頼んだ仕事の結果が埋もれないようにするため。 */
export const WORK_ONLY: WorkFilter = [{ field: "routine", is: false }];

/**
 * 値を、条件の1つとして読む。
 *
 * @param value URL の値か、選んだ値から組み立てた形。
 * @returns 読めなければ undefined。
 */
export function readCondition(value: unknown): FilterCondition | undefined {
  return conditionSchema.safeParse(value).data;
}

/**
 * 画面の、初めの絞り方。一覧は絞らず、履歴は「作業」にする。
 *
 * @param view 画面。
 */
export function defaultFilterOf(view: ListView): WorkFilter {
  return view === "history" ? WORK_ONLY : [];
}

/**
 * URL の `filter` に置く条件を決める。初めの絞り方は、URL に残さない。
 *
 * @param filter 条件。読めなければ undefined。
 * @param view 画面。
 */
export function filterInUrl(
  filter: WorkFilter | undefined,
  view: ListView,
): WorkFilter | undefined {
  return filter === undefined || isSameFilter(filter, defaultFilterOf(view))
    ? undefined
    : filter;
}

/**
 * URL の `filter` を、条件の並びとして読む。
 *
 * 読めない条件は、除いて残りを使う。手で書き換えた URL や古い URL で、画面をエラーにしないためである。
 *
 * @param value URL の問い合わせから読んだ値。
 * @returns 並びでなければ undefined(画面の初めの絞り方を使う)。
 */
export function readFilter(value: unknown): WorkFilter | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.reduce<WorkFilter>((filter, one) => {
    const condition = readCondition(one);
    return condition === undefined ? filter : withCondition(filter, condition);
  }, []);
}

/**
 * 条件を足す。同じ名前の条件があれば、その場所で置き換える。
 *
 * レビューか監査を選んだら、「レビューと監査を除く」は外す。残すと、何も出なくなるためである。
 *
 * @param filter 今の条件。
 * @param condition 足す条件。
 */
export function withCondition(
  filter: WorkFilter,
  condition: FilterCondition,
): WorkFilter {
  const next = filter.some(({ field }) => field === condition.field)
    ? filter.map((one) => (one.field === condition.field ? condition : one))
    : [...filter, condition];
  return picksRoutine(condition)
    ? next.filter((one) => !(one.field === "routine" && !one.is))
    : next;
}

/**
 * 条件を外す。
 *
 * @param filter 今の条件。
 * @param field 外す条件の名前。
 */
export function withoutField(
  filter: WorkFilter,
  field: FilterField,
): WorkFilter {
  return filter.filter((one) => one.field !== field);
}

// レビューか監査のタスクを、選んで出そうとしている条件か。
function picksRoutine(condition: FilterCondition): boolean {
  if (condition.field === "kind") {
    return condition.not !== true && condition.values.includes("review");
  }
  if (condition.field === "source") {
    return (
      condition.not !== true &&
      condition.values.some(
        (source) => source === "audit" || source === "github_pull_request",
      )
    );
  }
  return false;
}

/**
 * 値を並べて選ぶ条件の、選んである値と、「選んだもの以外」にしてあるか。
 *
 * @param filter 今の条件。
 * @param field 条件の名前。
 */
export function choiceIn(
  filter: WorkFilter,
  field: FilterChoiceField,
): { readonly values: readonly (string | null)[]; readonly not: boolean } {
  const found = filter.find((one) => one.field === field);
  return found !== undefined && "values" in found
    ? { values: found.values, not: found.not === true }
    : { values: [], not: false };
}

/**
 * 値を並べて選ぶ条件の、値と向きを決める。
 *
 * @param filter 今の条件。
 * @param field 条件の名前。
 * @param values 選んだ値。空なら、条件ごと外す。
 * @param not 「選んだもの以外」にするか。
 */
export function withChoice(
  filter: WorkFilter,
  field: FilterChoiceField,
  values: readonly (string | null)[],
  not: boolean,
): WorkFilter {
  const condition = readCondition({
    field,
    values,
    ...(not ? { not: true } : {}),
  });
  return condition === undefined
    ? withoutField(filter, field)
    : withCondition(filter, condition);
}

/**
 * 値を1つ、選ぶか外す。まとめて1つの選択肢にした値(2つの「確認待ち」)は、一緒に動かす。
 *
 * @param filter 今の条件。
 * @param field 条件の名前。
 * @param option 選択肢が持つ値。
 */
export function toggleChoice(
  filter: WorkFilter,
  field: FilterChoiceField,
  option: readonly (string | null)[],
): WorkFilter {
  const { values, not } = choiceIn(filter, field);
  const rest = values.filter((value) => !option.includes(value));
  // 一部だけが選ばれていれば、残りも選ぶ。
  const chosen = values.length - rest.length === option.length;
  return withChoice(filter, field, chosen ? rest : [...rest, ...option], not);
}

/**
 * はいかいいえの条件の、今の値を答える。
 *
 * @param filter 今の条件。
 * @param field 条件の名前。
 * @returns この条件で絞っていなければ undefined。
 */
export function flagIn(
  filter: WorkFilter,
  field: FilterFlagField,
): boolean | undefined {
  const found = filter.find((one) => one.field === field);
  return found !== undefined && "is" in found ? found.is : undefined;
}

// 並べ方の違いを消した形。条件も値も、順に意味はない。
function normalized(filter: WorkFilter): string {
  return JSON.stringify(
    filter
      .map((one) =>
        "values" in one
          ? { ...one, values: one.values.map(String).toSorted() }
          : one,
      )
      .map((one) =>
        Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)),
      )
      .map((entries) => JSON.stringify(entries))
      .toSorted(),
  );
}

/**
 * 2つの条件の並びが、同じタスクを残すかを答える。条件と値の順は見ない。
 */
export function isSameFilter(a: WorkFilter, b: WorkFilter): boolean {
  return normalized(a) === normalized(b);
}

/**
 * タスクの一覧の条件から、終わったタスクに当てる条件を決める。「最近終了したもの」と、履歴へのリンクが使う。
 *
 * 一覧で何も絞らなければ「作業」にする。絞っていても、レビューと監査は、選ばない限り除く。
 *
 * @param filter タスクの一覧の条件。
 */
export function finishedFilterOf(filter: WorkFilter): WorkFilter {
  return filter.some(({ field }) => field === "routine") ||
    filter.some(picksRoutine)
    ? filter
    : [...WORK_ONLY, ...filter];
}
