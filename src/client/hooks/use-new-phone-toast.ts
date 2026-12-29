import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useOnPhone } from "@/client/components/phone-mode";
import { notifySuccess } from "@/client/components/toaster";
import { createSeenPhones } from "@/client/lib/seen-phones";
import { type AttentionEntry, attentionText } from "@/shared/attention-text";

const seen = createSeenPhones(() => localStorage);

/**
 * デバイスが登録されたら、どの画面を見ていても、トーストで伝える。アプリの枠で1回だけ呼ぶ。
 *
 * 登録すると、この Mac の外から操作できる端末が増える。知らないうちに増えたことに、気づけるようにするためである。
 * 見ていないときは、通知(`useNotifications`)が伝える。デバイスの画面では出さない。
 *
 * @param attention 今の人の出番。読めていなければ undefined。
 */
export function useNewPhoneToast(
  attention: readonly AttentionEntry[] | undefined,
): void {
  const navigate = useNavigate();
  const onPhone = useOnPhone();
  useEffect(() => {
    if (attention === undefined || onPhone) return;
    for (const entry of seen.takeNew(attention)) {
      notifySuccess(attentionText(entry).title, {
        label: "確かめる",
        onClick: () => void navigate({ to: "/settings/devices" }),
      });
    }
  }, [attention, navigate, onPhone]);
}
