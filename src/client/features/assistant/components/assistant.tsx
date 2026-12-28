import { AnimatePresence } from "motion/react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import type { DocLabel } from "@/client/features/assistant/components/answer-sources";
import { AssistantButton } from "@/client/features/assistant/components/assistant-button";
import { AssistantPanel } from "@/client/features/assistant/components/assistant-panel";
import type { AssistantPanelControl } from "@/client/features/assistant/hooks/use-assistant-panel";
import { useConversation } from "@/client/features/assistant/hooks/use-conversation";
import { losesOnReload } from "@/client/features/assistant/lib/conversation";
import { isDismissKey } from "@/client/features/assistant/lib/keys";
import { isFocusLost } from "@/client/lib/main-content";

/**
 * 右下のボタンと、アシスタントの枠。アプリの枠に1つだけ置く。
 *
 * 会話と打ちかけの文は、ここが持つ。画面を移っても、枠を閉じても残り、枠を閉じても答えは止めない。
 * 画面の決まりの SSOT は docs/ui/assistant.md にある。
 *
 * @param panel 枠の開閉(`useAssistantPanel`)。
 * @param narrowButton 狭い幅で、右下のボタンの代わりに枠を開くボタン。アプリの下の帯が持つ。
 * @param hidden ボタンも枠も出さないか(離席の幕の間)。会話は残る。
 * @param path 見ている画面のパス。まだ解決していなければ undefined。
 * @param isOverUsage 利用の枠が、新しく着手しない使用率に達しているかを答える関数。
 * @param docLabel 根拠のページの名前を引く関数。
 * @param busy 読み込み直すと失うものがある間、true にする置き場(`losesOnReload`)。
 */
export function Assistant({
  panel,
  narrowButton,
  hidden,
  path,
  isOverUsage,
  docLabel,
  busy,
}: {
  panel: AssistantPanelControl;
  narrowButton: RefObject<HTMLButtonElement | null>;
  hidden: boolean;
  path: string | undefined;
  isOverUsage: (now: Date) => boolean;
  docLabel: DocLabel;
  busy: RefObject<boolean>;
}) {
  const chat = useConversation();
  const [draft, setDraft] = useState("");
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const returnsFocus = useRef(false);
  const focusedRequest = useRef(0);
  const { open, show, hide, focusRequest } = panel;

  // 枠の中の操作で閉じたら、開いたボタンへフォーカスを戻す。スマホの幅のボタンは、閉じる動きが終わるまで枠に覆われているので、`returnToNarrowButton` が戻す。
  useEffect(() => {
    const wide = button.current;
    if (!open && !(returnsFocus.current && wide?.checkVisibility())) return;
    returnsFocus.current = false;
    if (!open) wide?.focus();
  }, [open]);
  const returnToNarrowButton = () => {
    if (!returnsFocus.current) return;
    returnsFocus.current = false;
    // リンクで画面を移ったときは、移った先の見出しがもう受け取っている。
    if (isFocusLost(document.activeElement)) narrowButton.current?.focus();
  };

  const { conversation } = chat;
  const working = losesOnReload({ open, draft, conversation });
  useEffect(() => {
    busy.current = working;
    return () => {
      busy.current = false;
    };
  }, [busy, working]);

  if (hidden) return null;

  const dismiss = () => {
    returnsFocus.current = true;
    hide();
  };
  // Esc は、枠かボタンにフォーカスがあるときだけ受ける。下の画面の Esc は、下の画面のものである。
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open || !isDismissKey(event)) return;
    event.preventDefault();
    dismiss();
  };

  return (
    <>
      <AnimatePresence initial={false}>
        {open && (
          <AssistantPanel
            key="panel"
            id={panelId}
            chat={chat}
            draft={draft}
            onDraftChange={setDraft}
            path={path ?? "/"}
            focusRequest={focusRequest}
            focusedRequest={focusedRequest}
            onDismiss={dismiss}
            onScreenClosed={returnToNarrowButton}
            onKeyDown={onKeyDown}
            isOverUsage={isOverUsage}
            docLabel={docLabel}
          />
        )}
      </AnimatePresence>
      <AssistantButton
        ref={button}
        open={open}
        panelId={panelId}
        onClick={open ? hide : show}
        onKeyDown={onKeyDown}
      />
    </>
  );
}
