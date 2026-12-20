import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

/** 次に着手する項目を選ぶときの、1項目分の材料。 */
export type StartCandidate = {
  readonly id: string;
  readonly position: number;
  /** 種別。初期設定の項目は、着手の確かめが違う(`start-next-work-item.ts`)。 */
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  /** 実際に使うリポジトリ。決まっていなければ null。 */
  readonly repository: string | null;
};

/**
 * 次に着手する作業項目を選ぶ。
 *
 * 待機中で、リポジトリが決まっていて、`blocked` にない項目のうち、並び順が一番上のものを選ぶ。
 *
 * @param candidates 選ぶ元の項目。並びは問わない。
 * @param blocked 着手してはいけない項目の ID。
 * @returns 選んだ項目の ID。着手できる項目がなければ undefined。
 */
export function nextWorkItem(
  candidates: readonly StartCandidate[],
  blocked: ReadonlySet<string>,
): string | undefined {
  let chosen: StartCandidate | undefined;
  for (const candidate of candidates) {
    const canStart =
      candidate.status === "todo" &&
      candidate.repository !== null &&
      !blocked.has(candidate.id);
    if (
      canStart &&
      (chosen === undefined || candidate.position < chosen.position)
    ) {
      chosen = candidate;
    }
  }
  return chosen?.id;
}

/** 再開する実行を選ぶときの、1つの一時停止の実行の材料。 */
export type ResumeCandidate = {
  readonly runId: string;
  /** 利用者が「再開」を押した時刻(UTC のミリ秒)。押していなければ null。 */
  readonly requestedAtMs: number | null;
  /** ファクトリーが自分で再開してよくなる時刻(UTC のミリ秒)。自分では再開しない実行なら null。 */
  readonly autoResumeAtMs: number | null;
};

// 時刻のある候補を、時刻の早い順に並べた実行の ID。同じ時刻なら、先に並んだもの。
function ordered(
  candidates: readonly ResumeCandidate[],
  timeOf: (candidate: ResumeCandidate) => number | null,
): readonly string[] {
  return candidates
    .flatMap((candidate) => {
      const at = timeOf(candidate);
      return at === null ? [] : [{ runId: candidate.runId, at }];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ runId }) => runId);
}

/**
 * 再開する実行を、再開する順に並べる。
 *
 * 「再開」を押された実行を、押した順に、ほかより先に並べる。
 * その後ろに、自動進行が入っているときだけ、自分で再開してよい時刻を過ぎた実行を、その時刻の順に並べる。
 * 先頭の実行を再開できないときに、次の実行を選ぶために、全部を並べる。
 *
 * @param candidates 一時停止の実行。並びは問わない。
 * @param autoRun 自動進行が入っているか。
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @returns 再開する実行の ID。再開する実行がなければ空。
 */
export function resumeOrder(
  candidates: readonly ResumeCandidate[],
  autoRun: boolean,
  nowMs: number,
): readonly string[] {
  const requested = ordered(candidates, (candidate) => candidate.requestedAtMs);
  if (!autoRun) return requested;
  const automatic = ordered(candidates, ({ autoResumeAtMs }) =>
    autoResumeAtMs !== null && autoResumeAtMs <= nowMs ? autoResumeAtMs : null,
  ).filter((runId) => !requested.includes(runId));
  return [...requested, ...automatic];
}

/**
 * 次に再開する実行を選ぶ。
 *
 * 「再開」を押された実行を、押した順に、ほかより先に選ぶ。
 * なければ、自動進行が入っているときだけ、自分で再開してよい時刻を過ぎた実行を、その時刻の順に選ぶ。
 *
 * @param candidates 一時停止の実行。並びは問わない。
 * @param autoRun 自動進行が入っているか。
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @returns 選んだ実行の ID。再開する実行がなければ undefined。
 */
export function nextResume(
  candidates: readonly ResumeCandidate[],
  autoRun: boolean,
  nowMs: number,
): string | undefined {
  return resumeOrder(candidates, autoRun, nowMs)[0];
}
