import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";

import {
  proseClassName,
  SHARED_COMPONENTS,
} from "@/client/components/markdown-prose";
import { ANSWER_MARKDOWN_OPTIONS } from "@/client/features/assistant/lib/answer-markdown";
import { isPlainClick } from "@/client/lib/click";
import { cn } from "@/client/lib/utils";

// 画面の中のリンクは、全体を読み込み直さずに移る。会話を残すためである。
function AnswerLink({
  href,
  children,
}: {
  href: string | undefined;
  children: ReactNode;
}) {
  const router = useRouter();
  if (href === undefined) return <>{children}</>;
  return (
    <a
      href={href}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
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
  a: ({ node: _node, href, children }) => (
    <AnswerLink href={href}>{children}</AnswerLink>
  ),
};

/**
 * 答えを、Markdown として出す。
 *
 * 答えはエージェントが書く文で、信頼しないデータである。描き方の決まりは `ANSWER_MARKDOWN_OPTIONS` にある。
 */
export function AssistantAnswer({ source }: { source: string }) {
  return (
    <div className={cn(proseClassName(), "text-sm/relaxed")}>
      <Markdown {...ANSWER_MARKDOWN_OPTIONS} components={COMPONENTS}>
        {source}
      </Markdown>
    </div>
  );
}
