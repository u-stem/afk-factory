import type { InternalErrorCount } from "@/server/domain/internal-error";
import {
  FAILURE_KINDS,
  type FailureKind,
  type RunResult,
} from "@/server/domain/run";

/** 期間の中に始めた実行。 */
export type StartedRun = {
  readonly result: RunResult;
  /** ファクトリーが一時停止にしたことがあるか(利用者の一時停止と、要件か設計の承認を待つ一時停止は含まない)。 */
  readonly pausedByFactory: boolean;
  /** 失敗の理由。失敗していないか、理由の記録がないか、読めなければ null。 */
  readonly failureKind: FailureKind | null;
  /** 入力待ちになったか。補足を渡して続けた後も真である。 */
  readonly awaitedInput: boolean;
  /** 人が、変更は要らないとして、入力待ちから完了にしたか。 */
  readonly changeUnneeded: boolean;
  readonly startedAt: Date;
  /** 実行のタスク。ごみ箱のタスクは、詳細を開けないので null。区切りごとの数字のために読んだときも null。 */
  readonly workItem: {
    readonly id: string;
    readonly number: number;
    readonly title: string;
  } | null;
};

/**
 * 作業の失敗か停止の理由の鍵。並びは、同じ件数の理由を並べる順である。
 *
 * - `change_unneeded`: `no_commits` で失敗し、人が、変更は要らないとして完了にしたもの。エージェントの結論が正しかったので、`no_commits` と分ける
 * - `paused_without_failure`: 失敗はせず、ファクトリーが一時停止にしただけのもの
 * - `unrecorded`: 失敗したが、理由の記録がないか、読めないもの
 */
export const STOP_REASON_KEYS = [
  ...FAILURE_KINDS,
  "change_unneeded",
  "paused_without_failure",
  "unrecorded",
] as const;

type StopReasonKey = (typeof STOP_REASON_KEYS)[number];

/** 止まった実行を持つタスク。同じタスクが、違う理由で止まれば、理由ごとに1つずつある。 */
type StoppedItem = NonNullable<StartedRun["workItem"]> & {
  readonly reason: StopReasonKey;
  /** この理由で止まった実行の数。 */
  readonly runs: number;
  /** この理由で止まった実行のうち、いちばん新しいものを始めた時刻(ISO 8601)。 */
  readonly lastStartedAt: string;
};

/** 理由ごとに返す、止まった実行を持つタスクの数の上限。件数のほうは、これを超えても、すべてを数える。 */
export const STOPPED_ITEM_LIMIT = 20;

/** 作業の失敗か停止の、理由ごとの件数。 */
export type StopReasonMetrics = {
  /** 理由ごとの件数。合計は、止まった割合(`stoppedRuns`)の分子と一致する。 */
  readonly counts: Readonly<Record<StopReasonKey, number>>;
  /** 失敗か停止のうち、入力待ちになった実行の数。理由の件数とは別の数え方で、足し合わせない。 */
  readonly awaitedInputCount: number;
  /**
   * 止まった実行を持つタスク。新しく始めた実行を持つものから並べ、理由ごとに `STOPPED_ITEM_LIMIT` 件まで。
   *
   * ごみ箱のタスクは入れないので、`runs` の合計は、件数より少ないことがある。
   */
  readonly items: readonly StoppedItem[];
};

/**
 * 期間に、記録がどこまであるか。
 *
 * - `none`: 期間のどこにもない(記録を始める前か、保存の期限を過ぎた)
 * - `partial`: 一部だけにある
 * - `full`: 期間のすべてにある
 */
export const RECORDING_COVERAGES = ["none", "partial", "full"] as const;

/** 記録の揃い方を添えた件数。 */
export type RecordedCount = {
  /** 件数。`recording` が `none` なら null。`partial` なら、記録のある分だけの件数である。 */
  readonly count: number | null;
  readonly recording: (typeof RECORDING_COVERAGES)[number];
  /** 記録が揃っている始まりの時刻(ISO 8601)。一度も記録を始めていなければ null。 */
  readonly since: string | null;
};

/** 期間の内部エラーの、場所と種類ごとの件数。 */
export type InternalErrorGroups = {
  /** 件数の多い順の、上位の組(`INTERNAL_ERROR_ROWS` まで)。 */
  readonly rows: readonly InternalErrorCount[];
  /** `rows` に入らなかった組を、まとめたもの。なければ null。 */
  readonly others: {
    /** まとめた組の数。 */
    readonly kinds: number;
    readonly count: number;
  } | null;
};

/** 期間の数字に出す、内部エラーの場所と種類の組の数の上限。これを超える組は、1つにまとめる。 */
export const INTERNAL_ERROR_ROWS = 20;

/** 内部エラーと予期しない停止の計算に使う、記録から読んだもの。 */
export type FailureRecordInput = {
  /** 読んだ期間。 */
  readonly period: {
    readonly since: Date | null;
    readonly until: Date | null;
  };
  readonly internalErrors: {
    /** 記録が揃っている始まり。一度も始めていなければ null。 */
    readonly recordedSince: Date | null;
    readonly count: number;
  };
  readonly unexpectedStops: {
    /** 記録が揃っている始まり。一度も始めていなければ null。 */
    readonly recordedSince: Date | null;
    readonly count: number;
  };
};

/**
 * 実行が、作業の失敗か停止に数えるものか。止まった割合の分子と、理由ごとの件数が、同じ決まりを使う。
 *
 * @param run 期間の中に始めた実行。
 */
export function isStoppedRun(run: StartedRun): boolean {
  return run.result === "failed" || run.pausedByFactory;
}

function stopReasonOf(run: StartedRun): StopReasonKey {
  if (run.result !== "failed") return "paused_without_failure";
  if (run.failureKind === "no_commits" && run.changeUnneeded) {
    return "change_unneeded";
  }
  return run.failureKind ?? "unrecorded";
}

// 止まった実行を、理由とタスクの組にまとめる。
function stoppedItemsOf(stopped: readonly StartedRun[]): StoppedItem[] {
  const items = new Map<string, StoppedItem>();
  const ofReason = new Map<StopReasonKey, number>();
  // 新しい順に見る。初めに出た実行が、組のいちばん新しい実行になる。
  const latestFirst = stopped.toSorted(
    (a, b) => b.startedAt.getTime() - a.startedAt.getTime(),
  );
  for (const run of latestFirst) {
    if (run.workItem === null) continue;
    const reason = stopReasonOf(run);
    const key = `${reason} ${run.workItem.id}`;
    const found = items.get(key);
    if (found !== undefined) {
      items.set(key, { ...found, runs: found.runs + 1 });
      continue;
    }
    const count = ofReason.get(reason) ?? 0;
    if (count === STOPPED_ITEM_LIMIT) continue;
    ofReason.set(reason, count + 1);
    items.set(key, {
      ...run.workItem,
      reason,
      runs: 1,
      lastStartedAt: run.startedAt.toISOString(),
    });
  }
  return [...items.values()];
}

/**
 * 作業の失敗か停止を、理由ごとに数える。1つの実行は、1つの理由だけに入れる。
 *
 * @param startedRuns 期間の中に始めた実行。
 * @returns 理由ごとの件数と、入力待ちになった実行の数と、止まった実行を持つタスク。
 */
export function computeStopReasons(
  startedRuns: readonly StartedRun[],
): StopReasonMetrics {
  const stopped = startedRuns.filter(isStoppedRun);
  const counts: Record<StopReasonKey, number> = {
    setup_failed: 0,
    checks_failed: 0,
    missing_trailer: 0,
    no_commits: 0,
    time_exceeded: 0,
    budget_exceeded: 0,
    extension_mismatch: 0,
    codex_unsupported: 0,
    agent_error: 0,
    leak_found: 0,
    leak_scan_failed: 0,
    publish_failed: 0,
    worktree_missing: 0,
    config_exists: 0,
    branch_diverged: 0,
    head_changed: 0,
    no_result: 0,
    no_requirements: 0,
    no_design: 0,
    conflict_unsupported: 0,
    conflict_unresolved: 0,
    review_state_unsafe: 0,
    sandbox_failed: 0,
    services_failed: 0,
    change_unneeded: 0,
    paused_without_failure: 0,
    unrecorded: 0,
  };
  for (const run of stopped) counts[stopReasonOf(run)] += 1;
  return {
    counts,
    awaitedInputCount: stopped.filter((run) => run.awaitedInput).length,
    items: stoppedItemsOf(stopped),
  };
}

function recordedCount(
  period: FailureRecordInput["period"],
  since: Date | null,
  count: number,
): RecordedCount {
  if (since === null) return { count: null, recording: "none", since };
  const sinceText = since.toISOString();
  if (period.until !== null && period.until.getTime() <= since.getTime()) {
    return { count: null, recording: "none", since: sinceText };
  }
  const full =
    period.since !== null && period.since.getTime() >= since.getTime();
  return { count, recording: full ? "full" : "partial", since: sinceText };
}

/**
 * 内部エラーと予期しない停止の、期間の件数を決める。
 *
 * @param input 記録から読んだもの。
 * @returns 記録の揃い方を添えた、2つの件数。
 */
export function computeFailureCounts(input: FailureRecordInput): {
  readonly internalErrors: RecordedCount;
  readonly unexpectedStops: RecordedCount;
} {
  const { period, internalErrors, unexpectedStops } = input;
  return {
    internalErrors: recordedCount(
      period,
      internalErrors.recordedSince,
      internalErrors.count,
    ),
    unexpectedStops: recordedCount(
      period,
      unexpectedStops.recordedSince,
      unexpectedStops.count,
    ),
  };
}

/**
 * 内部エラーの場所と種類の組を、上位だけ残し、残りを1つにまとめる。
 *
 * @param counts 場所と種類ごとの件数。多い順。
 * @returns 上位の組と、まとめた残り。
 */
export function groupInternalErrors(
  counts: readonly InternalErrorCount[],
): InternalErrorGroups {
  const rest = counts.slice(INTERNAL_ERROR_ROWS);
  return {
    rows: counts.slice(0, INTERNAL_ERROR_ROWS),
    others:
      rest.length === 0
        ? null
        : {
            kinds: rest.length,
            count: rest.reduce((sum, row) => sum + row.count, 0),
          },
  };
}
