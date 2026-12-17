import { useId } from "react";

import {
  AttemptBody,
  AttemptHeader,
  AttemptItem,
} from "@/client/features/work-items/components/attempt-frame";
import { AttemptTitle } from "@/client/features/work-items/components/attempt-header-parts";
import {
  type QueuedRequest,
  RequestContent,
} from "@/client/features/work-items/components/attempt-request-content";
import { formatDateTime } from "@/shared/date-format";
import { REVISION_MARK, REVISION_QUEUED_RESULT } from "@/shared/run-labels";

// 実行を始めていない依頼の回。実行の枠が空くまで、一番上に、回数、印、「修正待ち」と、頼んだことを出す。
// 実行を始めると、この回は、実行の回に替わる。取り消すと、縮んで消える。
export function QueuedAttempt({
  attempt,
  request,
  open,
  onToggle,
  now,
}: {
  attempt: number;
  request: QueuedRequest;
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
}) {
  const bodyId = useId();
  return (
    <AttemptItem newest last={false}>
      <AttemptHeader
        expandable
        open={open}
        onToggle={onToggle}
        bodyId={bodyId}
        pullRequest={undefined}
        reportNote={undefined}
        title={
          <AttemptTitle
            attempt={attempt}
            revisionMark={REVISION_MARK}
            result={REVISION_QUEUED_RESULT}
          />
        }
        meta={
          <span className="text-[13px] text-muted-foreground tabular-nums">
            <time dateTime={request.requestedAt} className="whitespace-nowrap">
              {formatDateTime(new Date(request.requestedAt), new Date(now))}
            </time>
          </span>
        }
      />
      <div id={bodyId}>
        <AttemptBody show={open}>
          <RequestContent entries={request.entries} withdrawNote />
        </AttemptBody>
      </div>
    </AttemptItem>
  );
}
