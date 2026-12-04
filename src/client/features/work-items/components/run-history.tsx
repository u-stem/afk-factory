import { useId } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { Phrases } from "@/client/components/phrases";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { RunResultLabel } from "@/client/features/work-items/components/kind-status-label";
import { formatDateTime } from "@/client/features/work-items/lib/date-time";
import {
  attemptText,
  FAILURE_LABELS,
} from "@/client/features/work-items/lib/run-labels";
import { elapsedMs } from "@/client/features/work-items/lib/run-summary";
import { formatMinutes, formatUsd } from "@/client/lib/duration";

function RunHistoryRow({ run, now }: { run: Run; now: number }) {
  return (
    // 回数を左の列に、それ以外を右の列に置く。折り返した2行目と失敗の理由は、右の列の左端(結果の文字)にそろう。
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 px-4 py-3 text-[13px]">
      <span className="w-12 text-muted-foreground tabular-nums">
        {attemptText(run.attempt)}
      </span>
      <div>
        {/* 狭い幅では、時間、金額、PR を2行目へ送る。 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="w-16 shrink-0">
            <RunResultLabel result={run.result} />
          </span>
          <time
            dateTime={run.startedAt}
            className="text-muted-foreground tabular-nums"
          >
            {formatDateTime(new Date(run.startedAt))}
          </time>
          <span className="flex items-center gap-4 tabular-nums max-sm:basis-full sm:ml-auto">
            {/* 進んでいる実行の時間は、1分ごとに変える(useMinuteClock)。毎秒は変えない。 */}
            <span>{formatMinutes(elapsedMs(run, now))}</span>
            <span>{formatUsd(run.costUsd)}</span>
            {run.prNumber !== null && run.prUrl !== null && (
              <ExternalLink href={run.prUrl}>PR #{run.prNumber}</ExternalLink>
            )}
          </span>
        </div>
        {run.failureKind !== null && (
          <p className="mt-1 text-pretty text-muted-foreground">
            <Phrases text={FAILURE_LABELS[run.failureKind]} />
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * 作業項目の実行の履歴。新しい順に、回数、結果、開始の日時、時間、金額、PR、失敗の理由を並べる。
 *
 * @param now 今の時刻(エポックからのミリ秒)。進んでいる実行の時間に使う。
 */
export function RunHistory({
  runs,
  now,
}: {
  runs: readonly Run[];
  now: number;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-10">
      <h2
        id={headingId}
        className="mb-2.5 text-[13px] font-semibold text-muted-foreground"
      >
        実行の履歴
      </h2>
      <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {runs.map((run) => (
          <RunHistoryRow key={run.id} run={run} now={now} />
        ))}
      </ol>
    </section>
  );
}
