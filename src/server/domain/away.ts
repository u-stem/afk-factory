import type { WorkItemStatus } from "@/server/domain/work-item";

/** 離席の間の、作業項目の状態の移り変わり1行。 */
export type AwayStatusChange = {
  /** 通し番号。読んだ並びは、この昇順である。 */
  readonly id: number;
  readonly workItemId: string;
  readonly from: WorkItemStatus;
  readonly to: WorkItemStatus;
  readonly changedAt: Date;
  /** 移した理由。値は、状態の履歴の理由の列と同じ。 */
  readonly reason: string;
};

// 時刻を、離席の期間の中に収める。
function clamp(ms: number, startMs: number, endMs: number): number {
  return Math.min(Math.max(ms, startMs), endMs);
}

// 項目ごとの移り変わり。読んだ並び(通し番号の昇順)のまま分ける。
function groupByItem(
  changes: readonly AwayStatusChange[],
): ReadonlyMap<string, readonly AwayStatusChange[]> {
  const grouped = new Map<string, AwayStatusChange[]>();
  for (const change of changes) {
    const rows = grouped.get(change.workItemId);
    if (rows === undefined) {
      grouped.set(change.workItemId, [change]);
    } else {
      rows.push(change);
    }
  }
  return grouped;
}

type Span = { readonly from: number; readonly to: number };

// 区間の和集合の長さ。重なる区間は、1回だけ数える。
function unionMs(spans: readonly Span[]): number {
  const sorted = spans.toSorted((a, b) => a.from - b.from);
  let total = 0;
  let reach = Number.NEGATIVE_INFINITY;
  for (const span of sorted) {
    const from = Math.max(span.from, reach);
    if (span.to > from) total += span.to - from;
    reach = Math.max(reach, span.to);
  }
  return total;
}

/**
 * 離席の間に、ファクトリーが作業した時間(ミリ秒)を数える。
 *
 * 項目が進行中に入ってから出るまでを、離席の期間で切る。実行が動いた時間の列(`runs.active_ms`)は、起動の終わりにまとめて足すので使わない。
 * 同時に動いた項目の時間は、重なりを1回だけ数える。時計で測った、ファクトリーが動いていた時間である。
 * 離席の前から進行中の項目は、始めから数える。離席の後まで進行中の項目は、終わりまで数える。
 * 離席の間に移り変わりがなく、進行中のままだった項目は、`runningNow` で見つけ、期間ぜんたいを数える。
 *
 * @param changes 離席の間の移り変わり。通し番号の昇順。
 * @param runningNow 終わりの時点で進行中の項目の ID。
 * @param startMs 離席の始めの時刻(UTC のミリ秒)。
 * @param endMs 離席の終わりの時刻(UTC のミリ秒)。
 * @returns 作業した時間(ミリ秒)。0 以上で、離席の長さを超えない。
 */
export function workMsOf(
  changes: readonly AwayStatusChange[],
  runningNow: ReadonlySet<string>,
  startMs: number,
  endMs: number,
): number {
  const grouped = groupByItem(changes);
  const spans: Span[] = [];
  for (const rows of grouped.values()) {
    let since: number | null = null;
    for (const [index, row] of rows.entries()) {
      // 最初の行が進行中から出るなら、離席の前から進行中である。
      if (index === 0 && row.from === "running") since = startMs;
      const at = clamp(row.changedAt.getTime(), startMs, endMs);
      if (row.to === "running" && since === null) {
        since = at;
      } else if (row.to !== "running" && since !== null) {
        spans.push({ from: since, to: at });
        since = null;
      }
    }
    if (since !== null) spans.push({ from: since, to: endMs });
  }
  for (const id of runningNow) {
    if (!grouped.has(id)) spans.push({ from: startMs, to: endMs });
  }
  return unionMs(spans);
}

/**
 * 離席の間に、利用の上限で実行が止まっていた時間(ミリ秒)を数える。
 *
 * 利用の上限で一時停止にした行(`usage_limit`)から、その項目が一時停止を出るか、自動進行が切れるか、離席が終わるかの、早い方までを数える。
 * 項目をまたいで重なった時間は、1回だけ数える。
 * 着手の前に控えた時間は、数えない。実行が止まった時間だけを、移り変わりから数える。
 *
 * @param changes 離席の間の移り変わり。通し番号の昇順。
 * @param autoRunOffAtMs 離席の間に、自動進行が切れた時刻(UTC のミリ秒)。
 * @param startMs 離席の始めの時刻(UTC のミリ秒)。
 * @param endMs 離席の終わりの時刻(UTC のミリ秒)。
 * @returns 実行が止まっていた時間(ミリ秒)。0 以上で、離席の長さを超えない。
 */
export function limitedMsOf(
  changes: readonly AwayStatusChange[],
  autoRunOffAtMs: readonly number[],
  startMs: number,
  endMs: number,
): number {
  const spans: Span[] = [];
  for (const rows of groupByItem(changes).values()) {
    rows.forEach((row, index) => {
      if (row.to !== "paused" || row.reason !== "usage_limit") return;
      const from = clamp(row.changedAt.getTime(), startMs, endMs);
      const left = rows.slice(index + 1).find((later) => later.to !== "paused");
      const leftAt =
        left === undefined
          ? endMs
          : clamp(left.changedAt.getTime(), startMs, endMs);
      const offAt = autoRunOffAtMs.find((at) => at >= from);
      spans.push({ from, to: Math.min(leftAt, offAt ?? endMs) });
    });
  }
  return unionMs(spans);
}

/** 「進んだこと」の1行の元。 */
export type AwayProgress = {
  readonly workItemId: string;
  readonly status: "done" | "merge_checking";
  readonly at: Date;
};

/**
 * 離席の間に終わったか、マージの後の CI 待ちになった項目を、新しい順に返す。
 *
 * 移り変わりのうち、移った先が完了かマージ後の CI 待ちのものを、項目ごとに最後の1行にする。
 * 今は進み終わっていない項目、削除した項目、今あなたの番の項目を外すのは、項目を読める呼び出し側である。
 *
 * @param changes 離席の間の移り変わり。通し番号の昇順。
 * @returns 項目ごとの最後の1行。新しい順。
 */
export function progressOf(
  changes: readonly AwayStatusChange[],
): readonly AwayProgress[] {
  const last = new Map<string, AwayProgress & { readonly id: number }>();
  for (const change of changes) {
    if (change.to !== "done" && change.to !== "merge_checking") continue;
    last.set(change.workItemId, {
      id: change.id,
      workItemId: change.workItemId,
      status: change.to,
      at: change.changedAt,
    });
  }
  return [...last.values()]
    .sort((a, b) => b.id - a.id)
    .map(({ workItemId, status, at }) => ({ workItemId, status, at }));
}

/** 離席の間に人の番になった項目と、その時刻。 */
export type AwayTurn = {
  readonly workItemId: string;
  /** 番になった時刻。移り変わりから分からなければ null。 */
  readonly at: Date | null;
};

/**
 * 離席の間に人の番になり、今もそうである項目を選ぶ。
 * 項目は、受け取った値のまま、時刻を足して返す。
 *
 * 今が人の番で、離席の始めに人の番でなかった項目か、離席の後に状態が移った項目である。
 * 状態を変えない行(一時停止のまま承認した行など)は、移ったとは数えない。
 * 時刻は、今の状態へ移った最後の行である。その行がなければ、最後の行である。行がなければ null。
 *
 * @param input `current` は今が人の番の項目と、その状態。`turnsAtStart` は離席の始めに人の番だった項目の ID。`changes` は離席の間の移り変わり(通し番号の昇順)。
 * @returns 離席の間に番になった項目。受け取った値に、番になった時刻(`at`)を足したもの。
 */
export function turnsDuringAway<
  Turn extends {
    readonly workItemId: string;
    readonly status: WorkItemStatus;
  },
>(input: {
  readonly current: readonly Turn[];
  readonly turnsAtStart: ReadonlySet<string>;
  readonly changes: readonly AwayStatusChange[];
}): readonly (Turn & { readonly at: Date | null })[] {
  const grouped = groupByItem(input.changes);
  return input.current.flatMap((turn) => {
    const rows = grouped.get(turn.workItemId) ?? [];
    const moved = rows.some((row) => row.from !== row.to);
    if (input.turnsAtStart.has(turn.workItemId) && !moved) return [];
    const into = rows.findLast((row) => row.to === turn.status);
    const at = (into ?? rows.at(-1))?.changedAt ?? null;
    return [{ ...turn, at }];
  });
}
