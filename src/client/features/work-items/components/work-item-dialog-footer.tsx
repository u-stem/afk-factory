import { useId } from "react";

import { DiscardButton } from "@/client/components/discard-button";
import { SaveButton } from "@/client/components/form-feedback";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import { ReadinessCheckButton } from "@/client/features/work-items/components/readiness-check-button";
import { WorkItemDialogMessages } from "@/client/features/work-items/components/work-item-dialog-messages";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";

/**
 * 追加と編集のダイアログの、下端の行。スマホの幅では、代わりに札の並び(`ComposerChips`)を置く。
 *
 * 「追加」は、並びの右端に置く。左の「破棄」が出入りしても、動かない。
 * 「不足を確かめる」は、主な操作より控えめにし、「破棄」から離して、右の並びの左端に置く。
 */
export function WorkItemDialogFooter({
  controls,
  session,
}: {
  controls: WorkItemDialogControls;
  session: number;
}) {
  const { save, discard, readiness, keepAdding } = controls;
  const keepAddingId = useId();
  return (
    <>
      {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
      <DiscardButton
        key={`discard-${session}`}
        visible={discard.visible}
        disabled={save.saving}
        onClick={discard.onDiscard}
      />
      <WorkItemDialogMessages key={`message-${session}`} controls={controls} />
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {readiness !== undefined && (
          <ReadinessCheckButton
            checking={readiness.checking}
            pending={readiness.pending}
            onCheck={readiness.check}
          />
        )}
        {keepAdding !== undefined && (
          <Label
            htmlFor={keepAddingId}
            className="cursor-pointer gap-2 whitespace-nowrap text-muted-foreground"
          >
            <Switch
              id={keepAddingId}
              size="sm"
              checked={keepAdding.checked}
              onCheckedChange={keepAdding.onChange}
            />
            続けて追加
          </Label>
        )}
        <SaveButton
          label={save.label}
          saving={save.saving}
          pending={save.pending}
        />
      </div>
    </>
  );
}
