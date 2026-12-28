import {
  type FilterCondition,
  type FilterDayField,
  readCondition,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";

/** 打った費用を読んだ結果。`empty` は、どちらの欄も空であること、`invalid` は、数でないか、下限が上限より大きいこと。 */
export type CostReading =
  | { readonly ok: true; readonly condition: FilterCondition }
  | { readonly ok: false; readonly reason: "empty" | "invalid" };

/**
 * 打った費用の下限と上限を、条件として読む。
 *
 * @param min 下限の欄の文字(米ドル)。空なら、下限を決めない。
 * @param max 上限の欄の文字(米ドル)。空なら、上限を決めない。
 */
export function readCost(min: string, max: string): CostReading {
  if (min.trim() === "" && max.trim() === "") {
    return { ok: false, reason: "empty" };
  }
  const condition = readCondition({
    field: "cost",
    ...(min.trim() === "" ? {} : { min: Number(min) }),
    ...(max.trim() === "" ? {} : { max: Number(max) }),
  });
  return condition === undefined
    ? { ok: false, reason: "invalid" }
    : { ok: true, condition };
}

/** 日付を選ぶカレンダーの、日の範囲。 */
export type DayRange = {
  readonly from: Date | undefined;
  readonly to?: Date | undefined;
};

/**
 * カレンダーで選んだ日を、条件として読む。1日だけを選んだら、その日だけにする。
 *
 * @param field 条件の名前。
 * @param range 選んだ範囲。
 * @returns 日を選んでいなければ undefined。
 */
export function periodCondition(
  field: FilterDayField,
  range: DayRange | undefined,
): FilterCondition | undefined {
  if (range?.from === undefined) return undefined;
  return readCondition({
    field,
    since: dayText(range.from),
    until: dayText(range.to ?? range.from),
  });
}

/**
 * 日の条件を、カレンダーに出す範囲にする。
 *
 * @param filter 今の条件。
 * @param field 条件の名前。
 * @returns 期間で絞っていなければ undefined(「7日以内」は、期間ではない)。
 */
export function periodIn(
  filter: WorkFilter,
  field: FilterDayField,
): DayRange | undefined {
  const found = filter.find((one) => one.field === field);
  if (found === undefined || !("since" in found || "until" in found)) {
    return undefined;
  }
  // 片方の端しかなければ、その日だけを出す。
  const days = [found.since, found.until]
    .filter((day) => day !== undefined)
    .map(dateOf);
  return { from: days[0], to: days.at(-1) };
}

// カレンダーは、この端末の時間帯の日を渡す。
function dayText(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateOf(day: string): Date {
  return new Date(`${day}T00:00:00`);
}
