import { ClockIcon } from "lucide-react";
import { useEffect } from "react";

import { StatusPage } from "@/client/components/status-page";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 更新でサーバーが止まっている間に、初めて開く画面の代わりに出す画面。
 *
 * ふだんは出ない。前の画面のまま少し待っても、つながらなかったときだけ出る(`UNREACHABLE_WAIT_MS`)。
 * 読み直しは続いているので(`livePollingInterval`)、サーバーが戻れば、開こうとした画面に替わる。押すものはない。
 * 替わると、見出しにあったフォーカスが行き場を失うので、新しい画面の見出しへ移す。
 */
export function UpdateWaitPage() {
  useEffect(() => focusMainHeadingIfLost, []);
  return (
    <StatusPage
      icon={<ClockIcon />}
      title="更新が終わったら開きます"
      description="サーバーが戻ると、この画面のまま自動で開きます。"
    />
  );
}
