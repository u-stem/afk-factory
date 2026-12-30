import { m, useIsPresent } from "motion/react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useId,
  useRef,
} from "react";

import { Button } from "@/client/components/ui/button";
import type { DocLabel } from "@/client/features/assistant/components/answer-sources";
import { AssistantContents } from "@/client/features/assistant/components/assistant-contents";
import { AssistantScreen } from "@/client/features/assistant/components/assistant-screen";
import type { useConversation } from "@/client/features/assistant/hooks/use-conversation";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isPlainClick } from "@/client/lib/click";
import { IN_VIEW } from "@/client/lib/focus-in-view";
import { EASE_OUT } from "@/client/lib/motion";

const TITLE = "アシスタント";

// 枠が、ボタンのある右下の角から、短く開く動き。
// 開くときは大きさを変えない(docs/ui/principles.md の「ダイアログ」にある、Chrome の描き方の理由)。
const OPEN_TRANSITION = { duration: 0.18, ease: EASE_OUT } as const;

function isInLink(target: EventTarget): boolean {
  return target instanceof Element && target.closest("a[href]") !== null;
}

/**
 * アシスタントの枠。
 *
 * 広い幅では、右下のボタンの上に開く。背景を暗くせず、下の画面を操作できる(non-modal)。
 * スマホの幅では、画面のすべてを使う(`AssistantScreen`)。
 * 広い幅の位置と大きさは、ボタンと、トーストを避ける値(`client/lib/toast-place.ts`)と揃える。
 *
 * @param focusRequest 開くよう頼まれた回数(`useAssistantPanel`)。
 * @param focusedRequest 最後にフォーカスを移し終えた頼み(`AssistantContents`)。
 * @param onScreenClosed スマホの幅の枠が、閉じる動きを終えたときに呼ぶ。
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
  onScreenClosed,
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
  focusedRequest: RefObject<number>;
  onDismiss: () => void;
  onScreenClosed: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  isOverUsage: (now: Date) => boolean;
  docLabel: DocLabel;
}) {
  const titleId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = usePhoneWidth();

  const clear = chat.conversation.length > 0 && (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="text-muted-foreground max-md:-mr-2 max-md:h-11 max-md:px-2 max-md:text-note"
      onClick={() => {
        chat.clear();
        // 押したボタンが消えるので、入力欄へ移す。
        input.current?.focus(IN_VIEW);
      }}
    >
      会話を消す
    </Button>
  );
  const contents = (
    <AssistantContents
      chat={chat}
      draft={draft}
      onDraftChange={onDraftChange}
      path={path}
      input={input}
      focusRequest={focusRequest}
      focusedRequest={focusedRequest}
      isOverUsage={isOverUsage}
      docLabel={docLabel}
    />
  );

  if (onPhone)
    return (
      <AssistantScreen
        id={id}
        title={TITLE}
        onDismiss={onDismiss}
        onClosed={onScreenClosed}
        onClick={(event: MouseEvent) => {
          // 今いる画面を指すリンクは、移っても何も変わらない。枠が画面を覆っているので、押したら閉じる。
          if (isPlainClick(event) && isInLink(event.target)) onDismiss();
        }}
        clear={clear}
      >
        {contents}
      </AssistantScreen>
    );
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
      initial={{ opacity: 0, x: 8, y: 8 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      exit={{
        opacity: 0,
        // 動きを減らす設定では、位置と大きさが一瞬で変わって見えるので、不透明度だけで消す。
        ...(reduceMotion ? {} : { x: 8, y: 8, scale: 0.97 }),
      }}
      transition={OPEN_TRANSITION}
      style={{ transformOrigin: "bottom right" }}
      className="fixed right-[max(1.5rem,env(safe-area-inset-right))] bottom-21 z-40 flex h-[min(70dvh,40rem)] w-100 flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg outline-none"
    >
      {/* 閉じるのは、下のボタンである。 */}
      <div className="flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-4">
        <h2 id={titleId} className="mr-auto text-sm font-semibold">
          {TITLE}
        </h2>
        {clear}
      </div>
      {contents}
    </m.div>
  );
}
