import { internalErrorBucket } from "@/server/domain/internal-error";

/** 内部エラーの急増の1つ。 */
export type InternalErrorSurge = {
  /** 急増と決めた時刻。 */
  readonly startedAt: Date;
  /** 始まりの境。隣り合う2つの区切りの合計が、この件数以上になって始まった。 */
  readonly threshold: number;
  /** 収まったと決めた時刻。続いていれば null。 */
  readonly endedAt: Date | null;
};

/** 1時間の区切りの、内部エラーの件数。 */
export type InternalErrorHour = {
  /** 区切りの始まりの時刻(UTC のミリ秒)。 */
  readonly bucketStart: number;
  readonly count: number;
};

/** 急増について、今決めること。始めるなら、始まりの境を添える。 */
type SurgeDecision =
  | { readonly kind: "start"; readonly threshold: number }
  | { readonly kind: "end" }
  | { readonly kind: "none" };

const HOUR_MS = 60 * 60 * 1000;

/** 急増の始まりと終わりを決める値。 */
export const INTERNAL_ERROR_SURGE_LIMITS = {
  /** 急増とみなす件数の下限。もともと0件に近い環境で、数件の揺れを知らせないため。 */
  minThreshold: 20,
  /** 急増とみなす、ふだんの平均に対する倍率。いつも多い環境で、鳴り続けないため。 */
  usualFactor: 5,
  /** ふだんの平均を取る長さ(時間)。 */
  usualHours: 7 * 24,
  /** ふだんを決めるのに要る長さ(時間)。短いと、数時間の多い少ないで境が振れるため。 */
  minUsualHours: 24,
  /** 収まったとみなすまで、少ないままでいる区切りの数。 */
  calmHours: 6,
} as const;

/**
 * 急増を決めるのに読む、過去の長さ(ミリ秒)。
 *
 * ふだんの平均を取る長さと、始まりの判断に使う2つの区切り(今と、1つ前)を合わせたものである。
 */
export const SURGE_LOOKBACK_MS =
  (INTERNAL_ERROR_SURGE_LIMITS.usualHours + 2) * HOUR_MS;

// 急増の間の区切りと、始まりの判断に使った、始まりの1つ前の区切りか。
function isInSurge(bucket: number, surge: InternalErrorSurge): boolean {
  const first = internalErrorBucket(surge.startedAt.getTime()) - HOUR_MS;
  return (
    bucket >= first &&
    (surge.endedAt === null || bucket <= surge.endedAt.getTime())
  );
}

// 今の始まりの境。ふだんの2時間あたりの平均の倍と、下限の、大きいほう。
// 長い急増でふだんの時間が足りないときは、直近の急増の始まりの境より下げない。
// 急増の前のふだんを、その境が覚えているため。下げると、元の件数に戻っても終わらず、終えてもまた始まる。
// 記録が足りず、ふだんを決められないときは null。いつもの件数を急増とみなすと、減るまで終わらないため。
function startThreshold(
  input: Parameters<typeof decideInternalErrorSurge>[0],
  countOf: (bucket: number) => number,
): number | null {
  const { minThreshold, minUsualHours, usualFactor, usualHours } =
    INTERNAL_ERROR_SURGE_LIMITS;
  if (input.recordedSince === null) return null;
  const recordedFrom = internalErrorBucket(input.recordedSince.getTime());
  // 今と1つ前の区切りは、始まりの判断に使うので、ふだんに入れない。
  const end = internalErrorBucket(input.now.getTime()) - HOUR_MS;
  if (end - recordedFrom < minUsualHours * HOUR_MS) return null;
  let hours = 0;
  let count = 0;
  for (let back = 1; back <= usualHours; back++) {
    const bucket = end - back * HOUR_MS;
    if (
      bucket < recordedFrom ||
      input.surges.some((surge) => isInSurge(bucket, surge))
    ) {
      continue;
    }
    hours += 1;
    count += countOf(bucket);
  }
  const usual = (count * 2) / Math.max(hours, minUsualHours);
  const lastSurge = hours < minUsualHours ? input.surges.slice(-1) : [];
  return Math.max(
    minThreshold,
    Math.ceil(usual * usualFactor),
    ...lastSurge.map(({ threshold }) => threshold),
  );
}

/**
 * 内部エラーの急増を、始めるか、終えるかを決める。
 *
 * - 始まり: 今と1つ前の区切りの合計が、境以上になったとき。境は、20件と、ふだんの2時間あたりの平均の5倍の、大きいほうである
 * - ふだん: その前の7日から、急増の間の区切りと、始まりの判断に使った区切りを、件数と時間の両方で除いたもの。記録を始める前も、時間に入れない
 * - ふだんの時間が1日に足りないとき: 記録が短いなら、始めない。長い急増のためなら、境を、直近の急増の始まりの境より下げない
 * - 終わり: 直近の6つの区切りで、隣り合う2つの合計がどれも、始まりの境の半分より少ないとき
 *
 * 終わりは、今の境でも急増でないことを、合わせて確かめる。
 * 急増の間に、ふだんが入れ替わって境が下がると、終えたすぐ後に、同じ件数でまた始まり、もう一度知らせてしまうため。
 *
 * @param input `now` は今の時刻。
 *   `hours` は、`now` から `SURGE_LOOKBACK_MS` 前までの、区切りごとの件数。0件の区切りは省いてよい。
 *   `recordedSince` は、内部エラーの記録が揃っている始まり。まだ始めていなければ null。
 *   `surges` は、同じ長さに重なる、過去と今の急増。始まった順に並べる。続いているものは、1つまでである。
 * @returns 決めたこと。変わらなければ `none`。
 */
export function decideInternalErrorSurge(input: {
  readonly now: Date;
  readonly hours: readonly InternalErrorHour[];
  readonly recordedSince: Date | null;
  readonly surges: readonly InternalErrorSurge[];
}): SurgeDecision {
  const counts = new Map(
    input.hours.map(({ bucketStart, count }) => [bucketStart, count]),
  );
  const countOf = (bucket: number) => counts.get(bucket) ?? 0;
  const current = internalErrorBucket(input.now.getTime());
  // `back` 個前の区切りと、その1つ前の区切りの合計。
  const pairSum = (back: number) =>
    countOf(current - back * HOUR_MS) + countOf(current - (back + 1) * HOUR_MS);

  const threshold = startThreshold(input, countOf);
  const open = input.surges.find(({ endedAt }) => endedAt === null);
  if (open === undefined) {
    return threshold !== null && pairSum(0) >= threshold
      ? { kind: "start", threshold }
      : { kind: "none" };
  }
  const calmBelow = Math.min(open.threshold / 2, threshold ?? Infinity);
  for (let back = 0; back < INTERNAL_ERROR_SURGE_LIMITS.calmHours - 1; back++) {
    if (pairSum(back) >= calmBelow) return { kind: "none" };
  }
  return { kind: "end" };
}
