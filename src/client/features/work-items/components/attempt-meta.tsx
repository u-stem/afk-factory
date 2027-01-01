import type { Run } from "@/client/features/work-items/api/work-items-api";
import { attemptFigures } from "@/client/features/work-items/lib/run-attempts";
import { formatDateTime } from "@/shared/date-format";

// 回の見出しの、開始の日時、時間、金額の添え書き(attemptFigures)。
// 開始の日時(「12月5日 19:51」)と時間(「1分」)は、途中で折り返さない。折り返すのは「·」の前だけにするため、「·」は、続く文と同じ、改行しない要素に入れる。「·」を行の終わりに残さない(docs/ui/principles.md の「日本語の改行」)。
export function AttemptMeta({ run, now }: { run: Run; now: number }) {
  const [time, cost] = attemptFigures(run, now);
  return (
    <span className="text-note text-muted-foreground tabular-nums">
      <time dateTime={run.startedAt} className="whitespace-nowrap">
        {formatDateTime(new Date(run.startedAt), new Date(now))}
      </time>
      {/* 進んでいる回の時間は、1分ごとに変える(useMinuteClock)。毎秒は変えない。 */}{" "}
      <span className="whitespace-nowrap">· {time}</span>{" "}
      <span className="whitespace-nowrap">· {cost}</span>
    </span>
  );
}
