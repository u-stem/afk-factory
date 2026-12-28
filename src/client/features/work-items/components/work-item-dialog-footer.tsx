import { HeadingIcon, ImageIcon } from "lucide-react";
import { useId, useRef } from "react";

import { DiscardButton } from "@/client/components/discard-button";
import { SaveButton } from "@/client/components/form-feedback";
import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { Button } from "@/client/components/ui/button";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import { ImageFileInput } from "@/client/features/work-items/components/attached-images";
import { WorkItemDialogMessages } from "@/client/features/work-items/components/work-item-dialog-messages";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import { IMAGE_FIELD_NOTE } from "@/client/features/work-items/lib/image-file";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";

function AttachButton({ attached }: { attached: AttachedImages }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {/* 貼り付けか、落とすことでも付けられることと、形式と大きさの上限は、見ただけでは分からないので、ここで伝える。 */}
      <QuietTooltip content={IMAGE_FIELD_NOTE} enabled side="bottom">
        <Button
          ref={attached.buttonRef}
          type="button"
          variant="ghost"
          size="sm"
          aria-label="画像を付ける"
          className="text-muted-foreground"
          onClick={() => input.current?.click()}
        >
          <ImageIcon />
          画像
        </Button>
      </QuietTooltip>
      <ImageFileInput inputRef={input} attached={attached} />
    </>
  );
}

/**
 * スマホでない幅の入力の窓の、下端の行。スマホでは、代わりに札の並び(`ComposerChips`)を置く。
 *
 * 左に、紙に載せるもの(画像、見出し)を、右に、保存に関わる操作を置く。
 * 「追加」は右端に、「破棄」は右の並びの左端に置く。「破棄」が出入りしても、ほかの操作は動かない。
 *
 * @param attached 付けている画像。画像を付けられない画面(編集)では undefined。
 * @param empty 題がまだ空か。保存のボタンを、押せない見た目にする。押すと、題の下に理由が出る。
 * @param onHeadings 「見出し」を押したときに呼ぶ。入れられないときは undefined で、ボタンを出さない。
 */
export function WorkItemDialogFooter({
  controls,
  session,
  attached,
  empty,
  onHeadings,
}: {
  controls: WorkItemDialogControls;
  session: number;
  attached: AttachedImages | undefined;
  empty: boolean;
  onHeadings: (() => void) | undefined;
}) {
  const { save, discard, keepAdding } = controls;
  const keepAddingId = useId();
  return (
    <div className="flex items-center gap-3 border-t border-border px-6 py-3">
      <div className="-ml-2.5 flex shrink-0 items-center gap-1 empty:hidden">
        {attached !== undefined && <AttachButton attached={attached} />}
        {onHeadings !== undefined && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="見出しを入れる"
            className="text-muted-foreground"
            onClick={onHeadings}
          >
            <HeadingIcon />
            見出し
          </Button>
        )}
      </div>
      <WorkItemDialogMessages key={`message-${session}`} controls={controls} />
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
        <DiscardButton
          key={`discard-${session}`}
          visible={discard.visible}
          disabled={save.saving}
          onClick={discard.onDiscard}
        />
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
          disabled={empty}
        />
      </div>
    </div>
  );
}
