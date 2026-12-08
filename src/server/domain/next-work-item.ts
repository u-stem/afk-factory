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
  /**
   * CI の確かめで止めた実行を、ファクトリーが再開を試してよくなる時刻（UTC のミリ秒）。試さない実行なら null。
   *
   * 自動進行によらず試す。利用者には「再開」を出さないので、印を外した操作を、再開の頼みとみなすため。
   */
  readonly ciRetryAtMs: number | null;
};

// 時刻のある候補のうち、時刻の一番早いものの ID。同じ時刻なら、先に並んだもの。
function earliest(
  candidates: readonly ResumeCandidate[],
  timeOf: (candidate: ResumeCandidate) => number | null,
): string | undefined {
  let chosen: { readonly runId: string; readonly at: number } | undefined;
  for (const candidate of candidates) {
    const at = timeOf(candidate);
    if (at !== null && (chosen === undefined || at < chosen.at)) {
      chosen = { runId: candidate.runId, at };
    }
  }
  return chosen?.runId;
}

/**
 * 次に再開する実行を選ぶ。
 *
 * 「再開」を押された実行を、押した順に、ほかより先に選ぶ。
 * なければ、CI の確かめで止めた実行のうち、試してよい時刻を過ぎたものを、その時刻の順に選ぶ。自動進行によらない。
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
  const requested = earliest(
    candidates,
    (candidate) => candidate.requestedAtMs,
  );
  if (requested !== undefined) return requested;
  const retry = earliest(candidates, ({ ciRetryAtMs }) =>
    ciRetryAtMs !== null && ciRetryAtMs <= nowMs ? ciRetryAtMs : null,
  );
  if (retry !== undefined || !autoRun) return retry;
  return earliest(candidates, ({ autoResumeAtMs }) =>
    autoResumeAtMs !== null && autoResumeAtMs <= nowMs ? autoResumeAtMs : null,
  );
}
