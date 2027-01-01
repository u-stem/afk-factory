import { useId } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import {
  MOCKUP_REVISION_LABEL,
  mockupRevisionLimitPlaceText,
  mockupRevisionNumberText,
  mockupRevisionPlacesText,
  mockupRevisionReasonText,
  mockupRevisionResultText,
  mockupRevisionSpentText,
  type MockupRevisionView,
} from "@/shared/mockup-revision-text";

// 直しの1件。注文は人か、人が判断を任せたエージェントが、場所の文と直さなかった理由はエージェントが書いた文なので、どれも、書かれたとおりの文字で出す。
function Revision({
  revision,
  runResult,
}: {
  revision: MockupRevisionView;
  runResult: Run["result"];
}) {
  const spent = mockupRevisionSpentText(revision, runResult);
  const places = mockupRevisionPlacesText(revision, true);
  const reason = mockupRevisionReasonText(revision, true);
  return (
    <li className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
        <span>
          {mockupRevisionNumberText(revision)} ·{" "}
          {mockupRevisionResultText(revision, runResult)}
        </span>
        {spent !== undefined && <span className="tabular-nums">{spent}</span>}
      </p>
      <p className="mt-1 text-note leading-relaxed text-pretty whitespace-pre-wrap wrap-anywhere">
        <WrappedText text={revision.note} />
      </p>
      {places !== undefined && (
        <p className="mt-1 text-xs/relaxed wrap-anywhere text-muted-foreground">
          場所: {places}
        </p>
      )}
      {reason !== undefined && (
        <p className="mt-1 text-xs/relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          理由: {reason}
        </p>
      )}
      <LimitPlaceNote text={mockupRevisionLimitPlaceText(revision)} />
    </li>
  );
}

/**
 * 回の中に出す、人が頼んだ画面のモックアップの直し。古い順に、結果、費用と時間、注文、指した場所、直せなかった理由を並べる。
 *
 * @param props `revisions` は、回の直し。1件以上あるときだけ置く。`runResult` は、回の結果で、終えていない直しがこれから続くかを決める。
 */
export function MockupRevisions({
  revisions,
  runResult,
}: {
  revisions: readonly MockupRevisionView[];
  runResult: Run["result"];
}) {
  const labelId = useId();
  return (
    <div>
      <p id={labelId} className="text-xs text-muted-foreground">
        {MOCKUP_REVISION_LABEL}
      </p>
      <ul aria-labelledby={labelId} className="mt-1.5 space-y-2">
        {revisions.map((revision) => (
          <Revision
            key={revision.number}
            revision={revision}
            runResult={runResult}
          />
        ))}
      </ul>
    </div>
  );
}
