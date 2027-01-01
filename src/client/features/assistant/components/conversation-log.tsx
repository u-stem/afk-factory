import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import type { DocLabel } from "@/client/features/assistant/components/answer-sources";
import { ExchangeView } from "@/client/features/assistant/components/exchange-view";
import { useFollowLatest } from "@/client/features/assistant/hooks/use-follow-latest";
import {
  type Conversation,
  retryableOf,
} from "@/client/features/assistant/lib/conversation";
import { suggestedQuestions } from "@/client/features/assistant/lib/suggestions";
import { APP_NAME } from "@/shared/app-name";

// 何も聞いていないときの中身。入力欄の近くに置く。
function Suggestions({
  path,
  onAsk,
}: {
  path: string;
  onAsk: (question: string) => void;
}) {
  return (
    <div className="mt-auto flex flex-col items-start gap-2">
      <p className="mb-1 text-sm text-pretty text-muted-foreground">
        <WrappedText text={`${APP_NAME} の使い方と、今の状況を聞けます。`} />
      </p>
      {suggestedQuestions(path).map((question) => (
        <Button
          key={question}
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-8 py-1.5 text-left whitespace-normal max-md:min-h-11 max-md:rounded-2xl max-md:px-4"
          onClick={() => onAsk(question)}
        >
          <WrappedText text={question} />
        </Button>
      ))}
    </div>
  );
}

/**
 * 会話を並べる、枠の中でスクロールする所。
 *
 * 文字が届くたびには読み上げない(`aria-live="off"`)。読み上げは、枠が別の領域で、まとめて伝える。
 */
export function ConversationLog({
  conversation,
  path,
  onAsk,
  onRetry,
  docLabel,
}: {
  conversation: Conversation;
  path: string;
  onAsk: (question: string) => void;
  onRetry: () => void;
  docLabel: DocLabel;
}) {
  const { box, onScroll } = useFollowLatest(conversation);
  const retryable = retryableOf(conversation);

  return (
    <div
      ref={box}
      onScroll={onScroll}
      role="log"
      aria-live="off"
      aria-label="会話"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-3 max-md:px-5 max-md:py-4"
    >
      {conversation.length === 0 ? (
        <Suggestions path={path} onAsk={onAsk} />
      ) : (
        <div className="flex flex-col gap-5">
          {conversation.map((exchange) => (
            <ExchangeView
              key={exchange.id}
              exchange={exchange}
              onRetry={exchange === retryable ? onRetry : undefined}
              docLabel={docLabel}
            />
          ))}
        </div>
      )}
    </div>
  );
}
