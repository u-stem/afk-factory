import type { WorkLogEntry } from "@/client/features/work-items/api/work-items-api";
import {
  isRunningSection,
  rowLayoutsOf,
  type SectionMark,
  sectionMarksOf,
  type SectionMember,
} from "@/client/features/work-items/lib/work-log";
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
  /** 見出しに添える、いちばん費用のかかったモデルと、その effort。モデルの名前が分からないか、記録がない起動は null。 */
  readonly model: {
    /** モデルの名前。ほかのモデルも呼んだ起動では、「ほか」を続ける。 */
    readonly name: string;
    /** 実際に使われた effort。分からなければ null。 */
    readonly effort: string | null;
  } | null;
  /** 見出しの右に添える、この起動の費用。費用が分からないか、記録がない起動は null。 */
  readonly costText: string | null;
  /** 区切りの終わりに出す一言。何もなければ空。 */
  readonly notes: readonly LaunchNote[];
};

const EMPTY_VIEW: LaunchCallsView = { model: null, costText: null, notes: [] };

// 文脈の大きさの一言を出す下限。窓に対する割合。
const NEAR_LIMIT_RATIO = 0.8;

// 一言に書く失敗の種類の数。これを超える種類は「ほか」にまとめる。
const NAMED_ERROR_TYPES = 2;

// 失敗の一言。種類は、状態コードをまとめた回数の多い順(同じ回数なら名前の順)に、2つまで書く。
function failedCallsNote(
  failures: NonNullable<LaunchCalls>["failures"],
): LaunchNote | null {
  if (failures.length === 0) return null;
  const count = failures.reduce((sum, failure) => sum + failure.count, 0);
  const totals = new Map<string, number>();
  for (const { errorType, count: each } of failures) {
    if (errorType !== null) {
      totals.set(errorType, (totals.get(errorType) ?? 0) + each);
    }
  }
  const types = [...totals]
    .sort(
      ([nameA, a], [nameB, b]) =>
        b - a || Number(nameA > nameB) - Number(nameA < nameB),
    )
    .map(([name]) => name);
  const named = types.slice(0, NAMED_ERROR_TYPES).join("、");
  const more = types.length > NAMED_ERROR_TYPES ? " ほか" : "";
  const detail = named === "" ? "" : `（${named}${more}）`;
  return {
    kind: "failed_calls",
    text: `モデルの呼び出しが${count}回失敗${detail}`,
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

// 見出しに添えるモデル。組は費用の高い順なので、先頭を主なものとする。補助の呼び出しだけに使った別のモデルは、名前を並べずに「ほか」とだけ言う。
function mainModelOf(
  models: NonNullable<LaunchCalls>["models"],
): LaunchCallsView["model"] {
  const [main, ...others] = models;
  if (main === undefined) return null;
  const more = others.some(({ model }) => model !== main.model) ? " ほか" : "";
  return { name: `${main.model}${more}`, effort: main.effort };
}

/**
 * 起動の、モデルの呼び出しの内訳から、画面に出すものを決める。
 *
 * モデルと費用は、見出しに添える。失敗した呼び出しと、文脈が窓の 80% に達したことは、区切りの終わりに一言で書く。
 * 何もなければ、何も出さない。
 *
 * @param calls 起動の件の `calls`。記録がない起動は null。
 */
export function launchCallsViewOf(calls: LaunchCalls): LaunchCallsView {
  if (calls === null) return EMPTY_VIEW;
  return {
    model: mainModelOf(calls.models),
    costText:
      calls.costUsdMicros === null
        ? null
        : formatUsd(calls.costUsdMicros / 1_000_000),
    notes: [failedCallsNote(calls.failures), contextNote(calls)].filter(
      (note) => note !== null,
    ),
  };
}

/** 起動の区切り1つが、見出しと終わりに出すもの。 */
type SectionBreakdown = LaunchCallsView & {
  /** 閉じた見出しに添える印。 */
  readonly marks: readonly SectionMark[];
  /** 区切りの中に、見える行(終わりの一言を含む)が1つでもあるか。ないときは、並びを作らない。 */
  readonly hasRows: boolean;
};

/**
 * 起動の区切り1つが、見出しと終わりに出すものを決める。
 *
 * 動いている起動(進行中の実行の、最後の起動で、終了の件がまだない区切り)には、モデルの呼び出しの内訳を出さない。
 * モデルも、費用も、「エラーあり」の印も、一言も、起動が終わってから、一度に現れる。
 * 本物の claude は、起動の間に、およそ5秒ごとに記録を送る。出すと、読み直しのたびに金額が変わり、印が途中で現れ、
 * 幅が変わってモデルが押し出される。画面は、ちらつかず、跳ばない。
 *
 * @param input `members` は区切りの件。`calls` は起動の件の `calls`。`running` は見せている実行が進行中か。`last` は、いちばん後ろの区切りか。
 */
export function sectionViewOf(input: {
  readonly members: readonly SectionMember[];
  readonly calls: LaunchCalls;
  readonly running: boolean;
  readonly last: boolean;
}): SectionBreakdown {
  const { members, running, last } = input;
  const live = isRunningSection({ members, running, last });
  const view = live ? EMPTY_VIEW : launchCallsViewOf(input.calls);
  return {
    ...view,
    marks: sectionMarksOf({
      members,
      running,
      last,
      failedCalls: view.notes.some((note) => note.kind === "failed_calls"),
    }),
    hasRows:
      view.notes.length > 0 || rowLayoutsOf(members).some((row) => row.visible),
  };
}
