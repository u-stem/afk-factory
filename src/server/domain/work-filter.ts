import {
  documentsOf,
  FLOW_PATTERN_NAMES,
  type FlowPattern,
} from "@/server/domain/flow-pattern";
import { GATE_DOCUMENT_NAMES } from "@/server/domain/gate-document";
import { JST_OFFSET_MS } from "@/server/domain/metrics-series";
import type {
  WorkItemKind,
  WorkItemSource,
  WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * 注意が必要な変更の条件の値。
 *
 * - `present`: 今の PR は、注意が必要な変更を含む
 * - `absent`: 今の PR に、注意が必要な変更がない
 * - `none`: 今の PR に、変更の要約の記録がない。PR のないタスクも当たる
 */
export const FILTER_CAUTIONS = ["present", "absent", "none"] as const;

/** 注意が必要な変更の条件の値。 */
export type FilterCaution = (typeof FILTER_CAUTIONS)[number];

/** 「流れ」の条件の値。書かせる文書か、どれも書かせない `none`。 */
export const FILTER_DOCUMENTS = [...GATE_DOCUMENT_NAMES, "none"] as const;

export type FilterDocument = (typeof FILTER_DOCUMENTS)[number];

/**
 * 日で絞る条件の名前。
 *
 * - `finished`: 完了か中止になった日。終わっていないタスクは、どの日にも当たらない
 * - `created`: 登録した日
 */
export const FILTER_DAY_FIELDS = ["finished", "created"] as const;

/**
 * はいか、いいえかで絞る条件の名前。
 *
 * - `routine`: ファクトリーが足した、レビューか監査のタスクである
 * - `issue`: 元の GitHub の Issue がある
 * - `split`: サブタスクに分けた
 * - `caused_bug`: 不具合の原因として、ほかのタスクから結ばれている
 * - `failed`: 失敗した実行がある
 * - `image`: 画像が付いている
 * - `recording`: 録れた録画がある
 */
export const FILTER_FLAG_FIELDS = [
  "routine",
  "issue",
  "split",
  "caused_bug",
  "failed",
  "image",
  "recording",
] as const;

export type FilterFlagField = (typeof FILTER_FLAG_FIELDS)[number];

// 値を並べて選ぶ条件。値のどれかに当たるタスクを残す。`not` を付けると、どれにも当たらないタスクを残す。
type Choice<Field extends string, Value> = {
  readonly field: Field;
  readonly values: readonly Value[];
  readonly not?: true | undefined;
};

/**
 * 値を並べて選ぶ条件。
 *
 * プロダクトの null は、未定(消されたプロダクトを含む)を表す。
 * 状態は、画面に出す状態で比べる。人の判断を待つ一時停止は、`paused` ではなく、`in_review` に当たる。
 */
export type FilterChoice =
  | Choice<"kind", WorkItemKind>
  | Choice<"product", string | null>
  | Choice<"status", WorkItemStatus>
  | Choice<"source", WorkItemSource>
  | Choice<"caution", FilterCaution>
  | Choice<"documents", FilterDocument>
  | Choice<"repository", string>;

/**
 * 日で絞る条件。`within` か、`since` と `until` の片方か両方を持つ。
 *
 * `within` は、今日を含めた日数である。保存した条件が、開いた日に合わせて動くようにするため、日付に直さずに持つ。
 * 日付は、日本時間の `YYYY-MM-DD` で、終わりの日を含む。
 */
export type FilterDays = {
  readonly field: (typeof FILTER_DAY_FIELDS)[number];
  readonly within?: number | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
};

/** タスクを絞る条件の1つ。 */
export type FilterCondition =
  | FilterChoice
  | FilterDays
  | { readonly field: "title"; readonly text: string }
  | {
      readonly field: "cost";
      /** 費用(米ドル)の下限。その額を含む。 */
      readonly min?: number | undefined;
      /** 費用(米ドル)の上限。その額を含む。 */
      readonly max?: number | undefined;
    }
  | { readonly field: FilterFlagField; readonly is: boolean };

/** タスクを絞る条件の並び。すべての条件に当たるタスクを残す。空なら絞らない。 */
export type WorkFilter = readonly FilterCondition[];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 「N日以内」の、最初の日の始まりを答える。日は日本時間で数える。
 *
 * @param within 今日を含めた日数。1以上の整数。
 * @param now 今の時刻。
 * @returns 最初の日の0時。UTC のミリ秒。
 */
export function filterDaysStart(within: number, now: Date): number {
  const today = Math.floor((now.getTime() + JST_OFFSET_MS) / DAY_MS);
  return (today - (within - 1)) * DAY_MS - JST_OFFSET_MS;
}

/**
 * 「流れ」の条件の値に当たるパターンを答える。
 *
 * @param documents 条件の値。
 * @returns 値の文書のどれかを書くパターン。`none` があれば、文書を書かないパターンと、パターンを選んでいないことを表す null も含む。
 */
export function filterPatterns(
  documents: readonly FilterDocument[],
): readonly (FlowPattern | null)[] {
  const plain = documents.includes("none");
  const patterns = FLOW_PATTERN_NAMES.filter((pattern) => {
    const written = documentsOf(pattern);
    return written.length === 0
      ? plain
      : written.some((document) => documents.includes(document));
  });
  return plain ? [...patterns, null] : patterns;
}
