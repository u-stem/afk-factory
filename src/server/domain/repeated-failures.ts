import type { FailureKind } from "@/server/domain/run";
import { distinctClaudeCodeVersions } from "@/server/domain/run-launch";

/**
 * 同じ失敗を、繰り返しとして報告する、失敗した実行の数の下限。
 *
 * これより少ない数は、まだ傾向ではない。偶然の失敗に、改善を促さないため。
 */
export const REPEATED_FAILURE_THRESHOLD = 3;

/** 1つの繰り返しに付ける、実行の例の数の上限。新しいものから残す。 */
export const REPEATED_FAILURE_EVIDENCE_LIMIT = 5;

/**
 * 期間の中に始めた、失敗した実行。
 *
 * ファクトリーが打ち切った実行は、読む側が除いて渡す。
 * 失敗の詳細や、エージェントの文は持たない。信頼しない文を、報告に混ぜないため。
 */
export type FailedRun = {
  readonly runId: string;
  readonly workItemId: string;
  readonly attempt: number;
  readonly repository: string;
  readonly failureKind: FailureKind;
  /** 通らなかった検証の名前。検証が通らなかったのでなければ、あっても使わない。 */
  readonly failedCheck: string | null;
  /** 実行の起動が使った claude の版。最初に使った順で、重ねない。知らなければ空。 */
  readonly claudeCodeVersions: readonly string[];
  readonly startedAt: Date;
  /** 失敗した時刻。実行が終わった時刻で、なければ始めた時刻。 */
  readonly failedAt: Date;
};

/** 繰り返しの例として挙げる、失敗した実行1回。 */
type RepeatedFailureEvidence = {
  readonly workItemId: string;
  readonly runId: string;
  readonly attempt: number;
  readonly startedAt: Date;
};

/** 繰り返している失敗1つ。同じリポジトリ、失敗の種類、通らなかった検証の組み合わせ。 */
export type RepeatedFailureGroup = {
  readonly repository: string;
  readonly failureKind: FailureKind;
  /** 通らなかった検証の名前。失敗の種類が `checks_failed` のときだけ入る。 */
  readonly failedCheck: string | null;
  readonly runCount: number;
  /** 失敗した作業項目の数。同じ項目の失敗は1つに数える。 */
  readonly workItemCount: number;
  readonly lastFailedAt: Date;
  /**
   * 失敗した実行の起動が使った claude の版。重ねず、失敗が古い実行から順に並べる。知らなければ空。
   * 例として挙げる実行だけでなく、グループのすべての実行から集める。
   */
  readonly claudeCodeVersions: readonly string[];
  /** 新しい順の、失敗した実行。多いときは `REPEATED_FAILURE_EVIDENCE_LIMIT` で切る。 */
  readonly evidence: readonly RepeatedFailureEvidence[];
};

/** 繰り返している失敗の報告。 */
export type RepeatedFailures = {
  readonly threshold: number;
  readonly groups: readonly RepeatedFailureGroup[];
};

// 文字の並びを、実行する場所の言語に頼らず比べる。並びを決まった順にするため。
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// 新しく失敗した実行が先。同じ時刻なら、ID の大きい方が先。
function newerFirst(a: FailedRun, b: FailedRun): number {
  return (
    b.failedAt.getTime() - a.failedAt.getTime() || compareText(b.runId, a.runId)
  );
}

// 検証が通らなかったのでない失敗は、検証の名前で分けない。名前で分けないときは、名前を持ち越さない。
function checkOf(run: FailedRun, grouping: Grouping): string | null {
  return grouping.byCheck && run.failureKind === "checks_failed"
    ? run.failedCheck
    : null;
}

function groupKey(run: FailedRun, grouping: Grouping): string {
  return JSON.stringify([
    run.repository,
    run.failureKind,
    checkOf(run, grouping),
  ]);
}

// 名前のない検証が先。同じ組の失敗は1つにまとめるので、2つの名前が同じになることはない。
function compareCheck(a: string | null, b: string | null): number {
  if (a === null) return -1;
  return b === null ? 1 : compareText(a, b);
}

// `runs` は新しい順で、先頭が最後の失敗である。
function toGroup(
  latest: FailedRun,
  runs: readonly FailedRun[],
  grouping: Grouping,
): RepeatedFailureGroup {
  return {
    repository: latest.repository,
    failureKind: latest.failureKind,
    failedCheck: checkOf(latest, grouping),
    runCount: runs.length,
    workItemCount: new Set(runs.map((run) => run.workItemId)).size,
    lastFailedAt: latest.failedAt,
    // `runs` は新しい順なので、古い順に読み直す。
    claudeCodeVersions: distinctClaudeCodeVersions(
      [...runs].reverse().flatMap((run) => run.claudeCodeVersions),
    ),
    evidence: runs.slice(0, REPEATED_FAILURE_EVIDENCE_LIMIT).map((run) => ({
      workItemId: run.workItemId,
      runId: run.runId,
      attempt: run.attempt,
      startedAt: run.startedAt,
    })),
  };
}

/** 同じ失敗の分け方。 */
export type Grouping = {
  /**
   * 通らなかった検証の名前でも分けるか。
   * 分けなければ、リポジトリと失敗の種類だけで分け、結果の `failedCheck` は常に null になる。
   */
  readonly byCheck: boolean;
};

/**
 * 失敗した実行を、同じ失敗ごとに分け、繰り返しているものだけを返す。
 *
 * 同じ失敗とは、リポジトリと失敗の種類が同じことである。`grouping.byCheck` なら、通らなかった検証の名前も同じことを求める。
 * 検証の名前は、種類が `checks_failed` のときだけ見る。
 * `REPEATED_FAILURE_THRESHOLD` より少ない失敗は返さない。
 * 並びは、実行の数の多い順、最後の失敗の新しい順、リポジトリ、種類、検証の名前の順である。
 *
 * @param runs 期間の中に始めた、失敗した実行。
 * @param grouping 同じ失敗の分け方。
 * @returns しきい値と、繰り返している失敗。
 */
export function findRepeatedFailures(
  runs: readonly FailedRun[],
  grouping: Grouping,
): RepeatedFailures {
  // 新しい順に並べてから分けるので、各組で最初に入る実行が、その組の最後の失敗になる。
  const byKey = new Map<
    string,
    { readonly latest: FailedRun; readonly runs: FailedRun[] }
  >();
  for (const run of [...runs].sort(newerFirst)) {
    const key = groupKey(run, grouping);
    const group = byKey.get(key);
    if (group === undefined) byKey.set(key, { latest: run, runs: [run] });
    else group.runs.push(run);
  }
  const groups = [...byKey.values()]
    .filter(({ runs: group }) => group.length >= REPEATED_FAILURE_THRESHOLD)
    .map(({ latest, runs: group }) => toGroup(latest, group, grouping))
    .sort(
      (a, b) =>
        b.runCount - a.runCount ||
        b.lastFailedAt.getTime() - a.lastFailedAt.getTime() ||
        compareText(a.repository, b.repository) ||
        compareText(a.failureKind, b.failureKind) ||
        compareCheck(a.failedCheck, b.failedCheck),
    );
  return { threshold: REPEATED_FAILURE_THRESHOLD, groups };
}
