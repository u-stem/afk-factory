import { type RefObject, useEffect } from "react";

import type { DocLabel } from "@/client/features/assistant/components/answer-sources";
import { Composer } from "@/client/features/assistant/components/composer";
import { ConversationLog } from "@/client/features/assistant/components/conversation-log";
import type { useConversation } from "@/client/features/assistant/hooks/use-conversation";
import { answeringOf } from "@/client/features/assistant/lib/conversation";
import { spokenText } from "@/client/features/assistant/lib/wording";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { IN_VIEW } from "@/client/lib/focus-in-view";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

/**
 * アシスタントの枠の、見出しより下。会話と、質問の入力欄を並べる。
 *
 * 開くよう頼まれたら(`focusRequest` が増えたら)、入力欄へフォーカスを移す。
 * パレットから開いたときは、パレットが閉じて読み上げに戻るのを待つ。
 *
 * @param input 入力欄。押したボタンが消える操作の後にも、ここへフォーカスを移す。
 * @param focusedRequest 最後にフォーカスを移し終えた頼み。枠を描き直しても(離席の後など)、同じ頼みで移さないため、呼ぶ側が持つ。
 */
export function AssistantContents({
  chat: { conversation, ask, retry, stop },
  draft,
  onDraftChange,
  path,
  input,
  focusRequest,
  focusedRequest,
  isOverUsage,
  docLabel,
}: {
  chat: ReturnType<typeof useConversation>;
  draft: string;
  onDraftChange: (draft: string) => void;
  path: string;
  input: RefObject<HTMLTextAreaElement | null>;
  focusRequest: number;
  focusedRequest: RefObject<number>;
  isOverUsage: (now: Date) => boolean;
  docLabel: DocLabel;
}) {
  const now = useMinuteClock(true);
  const answering = answeringOf(conversation) !== undefined;

  useEffect(() => {
    const element = input.current;
    if (element === null || focusRequest === focusedRequest.current) return;
    return whenShownToScreenReaders(element, () => {
      focusedRequest.current = focusRequest;
      element.focus(IN_VIEW);
    });
  }, [focusRequest, focusedRequest, input]);

  const focusInput = () => input.current?.focus(IN_VIEW);
  const submit = () => {
    if (answering || draft.trim() === "") return;
    ask(draft, path);
    onDraftChange("");
  };

  return (
    <>
      <ConversationLog
        conversation={conversation}
        path={path}
        onAsk={(question) => {
          ask(question, path);
          focusInput();
        }}
        onRetry={() => {
          retry(path);
          focusInput();
        }}
        docLabel={docLabel}
      />
      <Composer
        ref={input}
        draft={draft}
        onDraftChange={onDraftChange}
        answering={answering}
        onSubmit={submit}
        onStop={() => {
          stop();
          focusInput();
        }}
        overUsage={isOverUsage(new Date(now))}
      />
      <p aria-live="polite" className="sr-only">
        {spokenText(conversation.at(-1), new Date(now))}
      </p>
    </>
  );
}
