import { useEffect, useState, useSyncExternalStore } from "react";

import { askAssistant } from "@/client/features/assistant/api/assistant-api";
import {
  type AssistantSession,
  createAssistantSession,
} from "@/client/features/assistant/lib/session";

/**
 * 会話を1つ持つ。画面を移っても、枠を閉じても、呼んだ部品がある間は残る。
 *
 * @returns 今の会話と、その操作(`AssistantSession`)。
 */
export function useConversation() {
  const [session] = useState<AssistantSession>(() =>
    createAssistantSession(askAssistant, crypto.randomUUID()),
  );
  // 部品ごと外れたら(サインインの画面に替わるなど)、答えを止める。
  useEffect(() => () => session.stop(), [session]);
  const conversation = useSyncExternalStore(session.subscribe, session.get);
  const { ask, retry, stop, clear } = session;
  return { conversation, ask, retry, stop, clear };
}
