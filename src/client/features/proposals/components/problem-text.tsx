import { Link } from "@tanstack/react-router";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { ExternalLink } from "@/client/components/external-link";
import { RenderGuard } from "@/client/components/render-guard";
import type { ProblemSourceView } from "@/client/features/proposals/lib/problem-source";

/** 文の中に置く、タスクへのリンクの見た目。 */
export const ITEM_LINK =
  "rounded-sm font-medium text-foreground tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** 問題を見つけた監査、見直した PR、日を、点で区切って並べる。監査と PR は、移れるリンクである。 */
export function ProblemSource({ source }: { source: ProblemSourceView }) {
  const { audit, pullRequest, day } = source;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-note text-muted-foreground tabular-nums">
      <Link
        to="/items/$id"
        params={{ id: audit.id }}
        data-return-focus={`/items/${audit.id}`}
        className={ITEM_LINK}
      >
        {audit.text}
      </Link>
      {pullRequest !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          {pullRequest.url === undefined ? (
            pullRequest.text
          ) : (
            <span className="text-foreground">
              <ExternalLink href={pullRequest.url}>
                {pullRequest.text}
              </ExternalLink>
            </span>
          )}
        </>
      )}
      <span aria-hidden="true">·</span>
      {day}
    </p>
  );
}

/** 問題の説明。監査のエージェントが書いた Markdown なので、描けなければ、そのままの文字で出す。 */
export function ProblemExplanation({
  id,
  body,
  size,
}: {
  /** 描けなかったことを忘れる鍵。別の問題に替わったら、もう一度描く。 */
  id: string;
  body: string | undefined;
  size: "body" | "chat";
}) {
  if (body === undefined || body === "") return null;
  return (
    <RenderGuard
      resetKey={id}
      fallback={
        <p className="wrap-anywhere whitespace-pre-wrap text-read/relaxed">
          {body}
        </p>
      }
    >
      <AgentMarkdown source={body} headingBase={4} size={size} />
    </RenderGuard>
  );
}
