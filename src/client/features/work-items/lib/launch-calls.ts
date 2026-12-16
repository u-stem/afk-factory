import type { WorkLogEntry } from "@/client/features/work-items/api/work-items-api";
import { formatUsd } from "@/shared/duration";

/** 起動の件が持つ、モデルの呼び出しの内訳。記録がない起動は null。 */
type LaunchCalls = Extract<WorkLogEntry, { kind: "launch" }>["calls"];

/** 区切りの終わりに出す一言の種類。 */
type LaunchNoteKind = "failed_calls" | "context_near_limit";

/** 区切りの終わりに出す一言。 */
export type LaunchNote = {
  readonly kind: LaunchNoteKind;
  readonly text: string;
};

/** 起動の見出しと区切りの終わりに出すもの。 */
export type LaunchCallsView = {
  /** 見出しの右に添える、この起動の費用。費用が分からないか、記録がない起動は null。 */
  readonly costText: string | null;
  /** 区切りの終わりに出す一言。何もなければ空。 */
  readonly notes: readonly LaunchNote[];
};

// 文脈の大きさの一言を出す下限。窓に対する割合。
const NEAR_LIMIT_RATIO = 0.8;

// 一言に書く失敗の種類の数。これを超える種類は「ほか」にまとめる。
const NAMED_ERROR_TYPES = 2;

// 失敗の一言。種類は、回数の多い順に、2つまで書く。
function failedCallsNote(
  failures: NonNullable<LaunchCalls>["failures"],
): LaunchNote | null {
  if (failures.length === 0) return null;
  const count = failures.reduce((sum, failure) => sum + failure.count, 0);
  const types = [
    ...new Set(
      failures.flatMap(({ errorType }) =>
        errorType === null ? [] : [errorType],
      ),
    ),
  ];
  const named = types.slice(0, NAMED_ERROR_TYPES).join("、");
  const more = types.length > NAMED_ERROR_TYPES ? " ほか" : "";
  const detail = named === "" ? "" : `（${named}${more}）`;
  return {
    kind: "failed_calls",
    text: `モデルの呼び出しが ${count} 回失敗${detail}`,
  };
}

// 文脈の一言。窓の 80% 以上に達したときだけ。割合は、小数を切り捨て、100% を超えない。
function contextNote(calls: NonNullable<LaunchCalls>): LaunchNote | null {
  const { peakContextTokens: peak, contextWindowSize: window } = calls;
  if (peak === null || window === null || window <= 0) return null;
  if (peak / window < NEAR_LIMIT_RATIO) return null;
  const percent = Math.min(100, Math.floor((peak / window) * 100));
  return {
    kind: "context_near_limit",
    text: `コンテキストが上限の ${percent}% に達した`,
  };
}

/**
 * 起動の、モデルの呼び出しの内訳から、画面に出すものを決める。
 *
 * 費用は、見出しに添える。失敗した呼び出しと、文脈が窓の 80% に達したことは、区切りの終わりに一言で書く。
 * 何もなければ、何も出さない。
 *
 * @param calls 起動の件の `calls`。記録がない起動は null。
 */
export function launchCallsViewOf(calls: LaunchCalls): LaunchCallsView {
  if (calls === null) return { costText: null, notes: [] };
  return {
    costText:
      calls.costUsdMicros === null
        ? null
        : formatUsd(calls.costUsdMicros / 1_000_000),
    notes: [failedCallsNote(calls.failures), contextNote(calls)].filter(
      (note) => note !== null,
    ),
  };
}
