import { RotateCwIcon } from "lucide-react";

import { RowActionButton } from "@/client/features/products/components/row-action-button";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";

/**
 * 設定ファイルを読み直す「再確認」のボタン。読み取れなかった理由のそばに置く。スマホの画面では、何も出さない。
 *
 * @param props.subject 読み直すもの。読み上げの名前に使う。
 * @param props.busy 読み直しているか。
 */
export function RecheckButton({
  subject,
  busy,
  onPress,
}: {
  subject: string;
  busy: boolean;
  onPress: () => void;
}) {
  const pending = usePendingDelay(busy);
  return (
    <RowActionButton
      size="xs"
      icon={RotateCwIcon}
      pending={pending}
      pendingText="確認中"
      aria-busy={busy || undefined}
      aria-label={`${subject} を再確認`}
      onClick={onPress}
    >
      {REPOSITORY_RECHECK_TEXT}
    </RowActionButton>
  );
}
