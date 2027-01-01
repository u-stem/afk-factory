import { AgentMarkdown } from "@/client/components/agent-markdown";
import { ExternalLink } from "@/client/components/external-link";
import { RenderGuard } from "@/client/components/render-guard";
import { WrappedText } from "@/client/components/wrapped-text";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  type FindingItem,
  FindingList,
} from "@/client/features/work-items/components/finding-list";
import {
  findingStatusSummary,
  replyCaption,
  replyPostParts,
} from "@/client/features/work-items/lib/finding-list";
import { REPLY_POST_LINK_LABEL } from "@/shared/reply-post-text";
import {
  FINDING_SOURCE_LABEL,
  FINDING_WHOLE_PULL_REQUEST,
} from "@/shared/request-entry-text";

type RequestEntry = NonNullable<
  WorkItemDetail["changeRequest"]
>["entries"][number];

/** 修正依頼の中身のうち、レビューの指摘。 */
export type FindingEntry = RequestEntry & {
  readonly finding: NonNullable<RequestEntry["finding"]>;
};

// 指摘への答えを、行を開いたときの中身にする。答えの全文と、GitHub への投稿の、済んだことの1行を出す。
// 答えの種類は、行のアイコンが同じことを言わないときだけ、文の上に小さく出す。
function FindingReply({
  caption,
  body,
  done,
  link,
}: {
  caption: string | null;
  body: string;
  done: readonly string[];
  link: string | null;
}) {
  return (
    <>
      {caption !== null && (
        <p className="mb-0.5 text-xs text-muted-foreground">{caption}</p>
      )}
      <RenderGuard
        resetKey={body}
        fallback={
          <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
            {body}
          </p>
        }
      >
        <AgentMarkdown source={body} headingBase={4} size="card" />
      </RenderGuard>
      {done.length > 0 && (
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground text-pretty">
          <span>
            <WrappedText text={done.join(" · ")} />
          </span>
          {link !== null && (
            <span className="whitespace-nowrap">
              <ExternalLink href={link}>{REPLY_POST_LINK_LABEL}</ExternalLink>
            </span>
          )}
        </p>
      )}
    </>
  );
}

function toFindingItem({ id, finding, reply }: FindingEntry): FindingItem {
  const { alerts, done, link } = replyPostParts(reply?.post ?? null);
  return {
    key: id,
    title: finding.title,
    label: finding.label,
    depth: null,
    location: finding.location,
    status: finding.status,
    alerts,
    body:
      reply === null ? null : (
        <FindingReply
          caption={replyCaption(finding.status, reply.kind)}
          body={reply.body}
          done={done}
          link={link}
        />
      ),
  };
}

/**
 * 修正の実行に頼んだ、レビューの指摘。見出しが、件数と、直し方のまとめを1回だけ言い、下に、1件ずつの行を並べる(`FindingList`)。
 *
 * 開閉の状態は、呼ぶ側が持つ。
 *
 * @param labelId 見出しの要素の ID。一覧の名前にする。
 * @param entries 指摘。1件以上。
 * @param opened 開いている指摘の、中身の ID。
 * @param onToggle 指摘の行を押したときに、その中身の ID を渡して呼ぶ。
 */
export function RequestFindingsView({
  labelId,
  entries,
  opened,
  onToggle,
}: {
  labelId: string;
  entries: readonly FindingEntry[];
  opened: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  const summary = findingStatusSummary(
    entries.map(({ finding }) => finding.status),
  );
  return (
    <div role="group" aria-labelledby={labelId}>
      <p
        id={labelId}
        className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-note/5"
      >
        <span className="font-medium">
          {FINDING_SOURCE_LABEL}
          {entries.length}件
        </span>
        {summary !== null && (
          <span className="text-muted-foreground">
            <WrappedText text={summary} />
          </span>
        )}
      </p>
      <FindingList
        items={entries.map(toFindingItem)}
        whole={FINDING_WHOLE_PULL_REQUEST}
        summed
        opened={opened}
        onToggle={onToggle}
      />
    </div>
  );
}
