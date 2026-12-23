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
import { answeringOf } from "@/client/features/assistant/lib/conversation";
import { isDismissKey } from "@/client/features/assistant/lib/keys";

/**
 * 右下のボタンと、アシスタントの枠。アプリの枠に1つだけ置く。
 *
 * 会話と打ちかけの文は、ここが持つ。画面を移っても、枠を閉じても残り、枠を閉じても答えは止めない。
 * 画面の決まりの SSOT は docs/ui/assistant.md にある。
 *
 * @param panel 枠の開閉(`useAssistantPanel`)。
 * @param hidden ボタンも枠も出さないか(離席の幕の間)。会話は残る。
 * @param path 見ている画面のパス。まだ解決していなければ undefined。
 * @param isOverUsage 利用の枠が、新しく着手しない使用率を超えているかを答える関数。
 * @param docLabel 根拠のページの名前を引く関数。
 * @param busy 打ちかけの文があるか、答えている間、true にする置き場。枠を閉じていても、画面の読み込み直しで失わないようにする。
 */
export function Assistant({
  panel,
  hidden,
  path,
  isOverUsage,
  docLabel,
  busy,
}: {
  panel: AssistantPanelControl;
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

  // 枠の中の操作で閉じたら、ボタンへフォーカスを戻す。狭い幅のボタンは、閉じた描画の後に見えるので、ここで移す。
  useEffect(() => {
    if (open || !returnsFocus.current) return;
    returnsFocus.current = false;
    button.current?.focus();
  }, [open]);

  const working =
    draft.trim() !== "" || answeringOf(chat.conversation) !== undefined;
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
