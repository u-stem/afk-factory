import { useRouter } from "@tanstack/react-router";
import { InfoIcon, LightbulbIcon, TriangleAlertIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";

import { CopyableCode } from "@/client/components/copyable-code";
import { DiagramSlot } from "@/client/components/diagram-slot";
import { ExternalLink } from "@/client/components/external-link";
import {
  DISALLOWED,
  proseClassName,
  REMARK_PLUGINS,
  SHARED_COMPONENTS,
} from "@/client/components/markdown-prose";
import { toDocHref } from "@/client/features/docs/lib/doc-links";
import {
  type CalloutKind,
  isCalloutKind,
  rehypeDocTree,
} from "@/client/features/docs/lib/doc-tree";
import { isPlainClick } from "@/client/lib/click";
import { diagramSourceOf } from "@/client/lib/diagram-source";
import { hastText, rehypeKeptParts } from "@/client/lib/hast-text";
import { cn } from "@/client/lib/utils";

const REHYPE_PLUGINS = [rehypeDocTree, rehypeKeptParts];

// 囲みの名前とアイコン。色では分けない(docs/ui/principles.md の「色」)。
const CALLOUTS = {
  note: { label: "補足", icon: InfoIcon },
  tip: { label: "ヒント", icon: LightbulbIcon },
  warning: { label: "注意", icon: TriangleAlertIcon },
} as const satisfies Record<
  CalloutKind,
  { readonly label: string; readonly icon: typeof InfoIcon }
>;

function Callout({
  kind,
  children,
}: {
  kind: CalloutKind;
  children: ReactNode;
}) {
  const { label, icon: Icon } = CALLOUTS[kind];
  return (
    <div
      role="note"
      aria-label={label}
      className="my-[1.25em] rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm/relaxed [&_p]:my-0"
    >
      <p
        aria-hidden="true"
        className="mb-1! flex items-center gap-2 text-note font-semibold"
      >
        <Icon className="size-4 shrink-0" />
        {label}
      </p>
      {children}
    </div>
  );
}

// 見出しと、その左の余白に出す「#」のリンク。
// リンクは見出しの外に置く。見出しの名前(読み上げ)に、リンクの名前を混ぜないため。
// 押しても履歴を足さない。「戻る」が、直前の画面を見失わないようにするため。
function Heading({
  as: Tag,
  id,
  name,
  children,
}: {
  as: "h2" | "h3";
  id: string | undefined;
  name: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const href = `#${id ?? ""}`;
  return (
    <div className="group/heading relative">
      <a
        href={href}
        aria-label={`「${name}」へのリンク`}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          router.history.replace(
            `${router.state.location.pathname}${href}`,
            router.state.location.state,
          );
        }}
        className="absolute top-0 -left-5 hidden w-5 rounded-sm text-[1.1em] leading-snug font-normal text-muted-foreground no-underline opacity-0 outline-none group-hover/heading:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50 md:block"
      >
        #
      </a>
      {/* 目次から移ったときの上の余白は、目次の貼り付く位置(`top-6`)と同じにする。 */}
      <Tag id={id} tabIndex={-1} className="scroll-mt-6 focus:outline-none">
        {children}
      </Tag>
    </div>
  );
}

// ページへのリンクは、全体を読み込み直さずに移る。外の URL は、新しいタブで開く。
function DocLink({ href, children }: ComponentProps<"a">) {
  const router = useRouter();
  if (href === undefined) return <>{children}</>;
  if (href.startsWith("https://")) {
    return <ExternalLink href={href}>{children}</ExternalLink>;
  }
  return (
    <a
      href={href}
      onClick={(event) => {
        if (href.startsWith("#") || !isPlainClick(event)) return;
        event.preventDefault();
        router.history.push(href);
      }}
    >
      {children}
    </a>
  );
}

const COMPONENTS: Components = {
  ...SHARED_COMPONENTS,
  a: ({ node: _node, ...props }) => <DocLink {...props} />,
  h2: ({ node, id, children }) => (
    <Heading as="h2" id={id} name={node === undefined ? "" : hastText(node)}>
      {children}
    </Heading>
  ),
  h3: ({ node, id, children }) => (
    <Heading as="h3" id={id} name={node === undefined ? "" : hastText(node)}>
      {children}
    </Heading>
  ),
  // `mermaid` の囲みコードは、説明と同じく、図にする。
  // コードの箱は、設定の画面と同じ部品にする。写せる見た目を、アプリの中で1つにするため。
  pre: ({ node }) => {
    const code = (
      <CopyableCode
        code={node === undefined ? "" : hastText(node).trimEnd()}
        className="not-prose my-[1em] font-normal"
      />
    );
    const source = diagramSourceOf(node);
    return source === undefined ? (
      code
    ) : (
      <DiagramSlot source={source} fallback={code} />
    );
  },
  blockquote: ({ node, children }) => {
    const kind = node?.properties["data-callout"];
    return isCalloutKind(kind) ? (
      <Callout kind={kind}>{children}</Callout>
    ) : (
      <blockquote>{children}</blockquote>
    );
  },
};

// ガイドだけの字組み。説明より、見出しの前を広く取り、章ごとに区切って読めるようにする。
// 番号の付いた一覧は、手順である。丸い番号を縦の線でつなぎ、順に進むことを見せる。
// 手順の下の一覧は、手順の説明である。点を付けず、控えめな色の文にして、手順の名前を目立たせる。
// 番号は `counter` で付け、一覧の意味(読み上げの「1、2、3」)は、`ol` のまま残す。
// 表は、本文の幅いっぱいに広げる。説明の表と違い、列の中身を、狭い画面でも読める長さに書くため。
// 最初の列は、本文が広ければ折らない。
// どの列にも、最小の幅を付ける。狭い画面の4列の表で、列が1文字まで縮み、字が縦に並ぶのを防ぐため。
// 幅は、最初の列に4文字の言葉が入り、4列の表がスマホの幅に収まる大きさである。
const DOC_PROSE = cn(
  "[&_h2]:mt-[2em] [&_h2]:mb-[.6em] [&_h3]:mt-[1.75em]",
  "[&>ol]:my-[1.25em] [&>ol]:list-none [&>ol]:ps-0 [&>ol]:[counter-reset:step]",
  "[&>ol>li]:relative [&>ol>li]:m-0 [&>ol>li]:ps-10 [&>ol>li]:pb-5 [&>ol>li:last-child]:pb-0 [&>ol>li]:[counter-increment:step]",
  "[&>ol>li]:before:absolute [&>ol>li]:before:top-0 [&>ol>li]:before:left-0 [&>ol>li]:before:grid [&>ol>li]:before:size-6 [&>ol>li]:before:place-items-center [&>ol>li]:before:rounded-full [&>ol>li]:before:border [&>ol>li]:before:border-border [&>ol>li]:before:bg-muted [&>ol>li]:before:text-xs [&>ol>li]:before:font-medium [&>ol>li]:before:tabular-nums [&>ol>li]:before:content-[counter(step)]",
  "[&>ol>li:not(:last-child)]:after:absolute [&>ol>li:not(:last-child)]:after:top-7 [&>ol>li:not(:last-child)]:after:bottom-1 [&>ol>li:not(:last-child)]:after:left-3 [&>ol>li:not(:last-child)]:after:w-px [&>ol>li:not(:last-child)]:after:bg-border",
  "[&>ol>li]:font-medium [&>ol>li>ul]:mt-1 [&>ol>li>ul]:list-none [&>ol>li>ul]:ps-0 [&>ol>li>ul]:font-normal [&>ol>li>ul]:text-muted-foreground [&>ol>li>ul>li]:ps-0",
  "prose-table:w-full [&_:is(th,td)]:min-w-[5.5em] @4xl:[&_:is(th,td):first-child]:whitespace-nowrap [&_td:first-child]:font-medium [&_th]:text-note [&_th]:font-medium [&_th]:text-muted-foreground",
);

/**
 * ガイドのページの本文を、Markdown として出す。
 *
 * 出すのは、リポジトリにコミットした文書だけで、利用者とエージェントの文は渡さない。
 * 字組みは、タスクの説明と同じものに、ガイドだけの整え(`DOC_PROSE`)を足す。
 */
export function DocMarkdown({ source }: { source: string }) {
  return (
    <div className={cn(proseClassName(), DOC_PROSE)}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={toDocHref}
        disallowedElements={DISALLOWED}
        components={COMPONENTS}
      >
        {source}
      </Markdown>
    </div>
  );
}
