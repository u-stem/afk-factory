import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「中止した作業を残す期間」の値(日数)。 */
export type CanceledWorkDaysChoice = FactorySettings["canceledWorkDays"];

// 値の一覧。サーバーの一覧(`CANCELED_WORK_DAYS`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。
// サーバーの応答の型にない値は、型検査が断る。
const VALUES = [
  1, 3, 7, 14, 30,
] as const satisfies readonly CanceledWorkDaysChoice[];

const DAY_MS = 24 * 60 * 60 * 1000;

/** 「中止した作業を残す期間」の選択肢。この並びで出す。 */
export const CANCELED_WORK_DAYS_OPTIONS: readonly {
  readonly value: CanceledWorkDaysChoice;
  readonly label: string;
}[] = VALUES.map((value) => ({ value, label: `${value}日` }));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param raw 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseCanceledWorkDays(
  raw: string,
): CanceledWorkDaysChoice | undefined {
  return CANCELED_WORK_DAYS_OPTIONS.find(
    (option) => String(option.value) === raw,
  )?.value;
}

/**
 * 日数を変えると、新しく消えるようになる作業のフォルダの数を数える。
 *
 * 境目は、サーバーの `canceledWorkThreshold` と同じである。ちょうど `to` 日前に中止したものも数える。
 * 今の日数で、もう消えるものは数えない。裏の片付けが終わるまで、一覧に残っているだけのため。
 *
 * @param canceledAt 作業のフォルダを残している、中止の時刻(ISO 8601)。
 * @param days `from` は今の日数、`to` は選んだ日数。
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @returns 新しく消えるようになる数。日数を延ばすときは 0。
 */
export function countNewlyExpiredWork(
  canceledAt: readonly string[],
  days: { readonly from: number; readonly to: number },
  nowMs: number,
): number {
  return canceledAt.filter((at) => {
    const ageMs = nowMs - Date.parse(at);
    return ageMs >= days.to * DAY_MS && ageMs < days.from * DAY_MS;
  }).length;
}
