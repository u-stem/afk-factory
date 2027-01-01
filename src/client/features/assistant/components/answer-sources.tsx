import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import type { AnswerSource } from "@/client/features/assistant/lib/conversation";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";
import { workItemRef } from "@/shared/work-item-ref";

/** ページと見出しを指す文を引く関数。ないページは undefined。 */
export type DocLabel = (
  page: string,
  heading: string | null,
) => string | undefined;

const LINK_CLASS_NAME = cn("line-clamp-2", TEXT_LINK_CLASS_NAME);

function SourceLink({
  source,
  docLabel,
}: {
  source: AnswerSource;
  docLabel: DocLabel;
}) {
  if (source.type === "work_item") {
    return (
      <Link
        to="/items/$id"
        params={{ id: source.id }}
        className={LINK_CLASS_NAME}
      >
        <WrappedText text={`${workItemRef(source.number)} ${source.title}`} />
      </Link>
    );
  }
  return (
    <Link
      to="/docs/$page"
      params={{ page: source.page }}
      hash={source.heading ?? ""}
      className={LINK_CLASS_NAME}
    >
      <WrappedText
        text={docLabel(source.page, source.heading) ?? source.page}
      />
    </Link>
  );
}

/** 答えの下の根拠。ドキュメントのページと、タスクへのリンクを並べる。出すものがなければ、何も描かない。 */
export function AnswerSources({
  sources,
  docLabel,
}: {
  sources: readonly AnswerSource[];
  docLabel: DocLabel;
}) {
  const labelId = useId();
  // 画面の版が古いと、サーバーが指すページがないことがある。
  const shown = sources.filter(
    (source) =>
      source.type !== "doc" ||
      docLabel(source.page, source.heading) !== undefined,
  );
  if (shown.length === 0) return null;
  return (
    <div className="mt-3 text-note">
      <p id={labelId} className="text-xs font-medium text-muted-foreground">
        根拠
      </p>
      <ul
        aria-labelledby={labelId}
        className="mt-1 flex flex-col gap-1 max-md:gap-0 max-md:*:py-2"
      >
        {shown.map((source) => (
          <li key={JSON.stringify(source)}>
            <SourceLink source={source} docLabel={docLabel} />
          </li>
        ))}
      </ul>
    </div>
  );
}
