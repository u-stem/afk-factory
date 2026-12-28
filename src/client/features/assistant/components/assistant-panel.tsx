import { XIcon } from "lucide-react";
import { m, useIsPresent } from "motion/react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
} from "react";

import { Button } from "@/client/components/ui/button";
import type { DocLabel } from "@/client/features/assistant/components/answer-sources";
import { Composer } from "@/client/features/assistant/components/composer";
import { ConversationLog } from "@/client/features/assistant/components/conversation-log";
import type { useConversation } from "@/client/features/assistant/hooks/use-conversation";
import { answeringOf } from "@/client/features/assistant/lib/conversation";
import { spokenText } from "@/client/features/assistant/lib/wording";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { useIsMobile } from "@/client/hooks/use-mobile";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isPlainClick } from "@/client/lib/click";
import { EASE_OUT } from "@/client/lib/motion";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

// 枠が、ボタンのある右下の角から、短く開く動き。
// 開くときは大きさを変えない(docs/ui/principles.md の「ダイアログ」にある、Chrome の描き方の理由)。
const OPEN_TRANSITION = { duration: 0.18, ease: EASE_OUT } as const;

function isInLink(target: EventTarget): boolean {
  return target instanceof Element && target.closest("a[href]") !== null;
}

/**
 * アシスタントの枠。背景を暗くせず、下の画面を操作できる(non-modal)。
 *
 * 開くよう頼まれたら(`focusRequest` が増えたら)、入力欄へフォーカスを移す。
 * パレットから開いたときは、パレットが閉じて読み上げに戻るのを待つ。
 * 位置と大きさは、ボタンと、トーストを避ける値(`client/lib/toast-place.ts`)と揃える。
 */
export function AssistantPanel({
  id,
  chat,
  draft,
  onDraftChange,
  path,
  focusRequest,
  focusedRequest,
  onDismiss,
  onKeyDown,
  isOverUsage,
  docLabel,
}: {
  id: string;
  chat: ReturnType<typeof useConversation>;
  draft: string;
  onDraftChange: (draft: string) => void;
  path: string;
  focusRequest: number;
  /** 最後にフォーカスを移し終えた頼み。枠を描き直しても(離席の後など)、同じ頼みで移さないため、呼ぶ側が持つ。 */
  focusedRequest: RefObject<number>;
  onDismiss: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  isOverUsage: (now: Date) => boolean;
  docLabel: DocLabel;
}) {
  const titleId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  const isMobile = useIsMobile();
  const now = useMinuteClock(true);
  const { conversation, ask, retry, stop, clear } = chat;
  const answering = answeringOf(conversation) !== undefined;

  useEffect(() => {
    const element = input.current;
    if (element === null || focusRequest === focusedRequest.current) return;
    return whenShownToScreenReaders(element, () => {
      focusedRequest.current = focusRequest;
      element.focus();
    });
  }, [focusRequest, focusedRequest]);

  // 押したボタンが消える操作の後は、入力欄へ移す。
  const focusInput = () => input.current?.focus();
  const submit = () => {
    if (answering || draft.trim() === "") return;
    ask(draft, path);
    onDraftChange("");
  };

  return (
    <m.div
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      data-state={present ? "open" : "closed"}
      // 中の文を押しても、フォーカスが枠の中に残り、Esc で閉じられるようにする。
      tabIndex={-1}
      inert={!present}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        // 狭い幅では、枠が画面を覆う。今いる画面を指すリンクは、移っても何も変わらないので、押したら閉じる。
        if (isMobile && isPlainClick(event) && isInLink(event.target)) {
          onDismiss();
        }
      }}
      initial={{ opacity: 0, x: 8, y: 8 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      exit={{
        opacity: 0,
        // 動きを減らす設定では、位置と大きさが一瞬で変わって見えるので、不透明度だけで消す。
        ...(reduceMotion ? {} : { x: 8, y: 8, scale: 0.97 }),
      }}
      transition={OPEN_TRANSITION}
      style={{ transformOrigin: "bottom right" }}
      className="fixed right-[max(1.5rem,env(safe-area-inset-right))] bottom-21 z-40 flex h-[min(70dvh,40rem)] w-100 flex-col overflow-hidden rounded-xl outline-none border bg-popover text-popover-foreground shadow-lg max-md:inset-x-0 max-md:bottom-0 max-md:h-[70dvh] max-md:w-full max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-4">
        <h2 id={titleId} className="mr-auto text-sm font-semibold">
          アシスタント
        </h2>
        {conversation.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => {
              clear();
              focusInput();
            }}
          >
            会話を消す
          </Button>
        )}
        {/* 広い幅では、下のボタンが閉じる形になるので、置かない。 */}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          aria-label="閉じる"
          onClick={onDismiss}
        >
          <XIcon />
        </Button>
      </div>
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
    </m.div>
  );
}
