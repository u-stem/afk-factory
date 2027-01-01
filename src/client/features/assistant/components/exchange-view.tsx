import { Link } from "@tanstack/react-router";
import { Loader2Icon } from "lucide-react";
import { memo } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { DiagramPause } from "@/client/components/diagram-slot";
import { useOnPhone } from "@/client/components/phone-mode";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  AnswerSources,
  type DocLabel,
} from "@/client/features/assistant/components/answer-sources";
import type {
  Exchange,
  Outcome,
} from "@/client/features/assistant/lib/conversation";
import {
  activityText,
  outcomeNote,
} from "@/client/features/assistant/lib/wording";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";

// 答え終わらなかった理由と、聞き直すボタン。
function OutcomeLine({
  outcome,
  onRetry,
}: {
  outcome: Outcome;
  onRetry: (() => void) | undefined;
}) {
  const onPhone = useOnPhone();
  const note = outcomeNote(outcome, new Date());
  if (note === null) return null;
  return (
    <div className="mt-2 flex flex-col items-start gap-2 text-note text-muted-foreground">
      <p className="text-pretty">
        <WrappedText text={note.text} />
      </p>
      {note.link === "work_settings" && !onPhone && (
        <Link
          to="/settings/work"
          className={cn("font-medium", TEXT_LINK_CLASS_NAME)}
        >
          作業の設定を開く
        </Link>
      )}
      {onRetry !== undefined && (
        <Button type="button" variant="outline" size="xs" onClick={onRetry}>
          もう一度聞く
        </Button>
      )}
    </div>
  );
}

/**
 * 1つの質問と、その答え。
 *
 * 前の往復は、次の答えが届いても描き直さない(`memo`)。
 *
 * @param onRetry 「もう一度聞く」を出すときに渡す。
 */
export const ExchangeView = memo(function ExchangeView({
  exchange,
  onRetry,
  docLabel,
}: {
  exchange: Exchange;
  onRetry: (() => void) | undefined;
  docLabel: DocLabel;
}) {
  const { question, answer, tool, outcome } = exchange;
  return (
    <div>
      <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
        <span className="sr-only">質問: </span>
        {question}
      </p>
      <div className="mt-3">
        {answer !== "" && (
          <DiagramPause paused={outcome.kind === "answering"}>
            <AgentMarkdown source={answer} headingBase={3} size="chat" />
          </DiagramPause>
        )}
        {outcome.kind === "answering" && answer === "" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            {activityText(tool)}
          </p>
        )}
        {outcome.kind === "done" && (
          <AnswerSources sources={outcome.sources} docLabel={docLabel} />
        )}
        <OutcomeLine outcome={outcome} onRetry={onRetry} />
      </div>
    </div>
  );
});
