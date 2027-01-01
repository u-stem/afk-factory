import { type ReactNode, useRef } from "react";

import { ImageFileInput } from "@/client/features/work-items/components/attached-images";
import {
  ChipErrors,
  chipsOf,
  FieldChip,
} from "@/client/features/work-items/components/field-chip";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import type { ComposerField } from "@/client/features/work-items/lib/composer-chips";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";

/**
 * スマホの入力の画面の、下端の行。キーボードのすぐ上に、題と説明のほかの欄を、札にして1行に並べる。
 *
 * 札を押すと、下から面が出て、そこで選ぶ(`ComposerSheets`)。画像だけは、すぐにファイルを選ぶ。
 * 入りきらない札は、横へ流す。端で切れた札が、続きのあることを伝える。
 * 札の欄のエラーは、並びの上に出し、その札へフォーカスを移す。
 *
 * @param attached 付けている画像。画像を付けられない画面(編集)では undefined。
 * @param onPress 札を押したときに呼ぶ。
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param children 並びの上に置く、知らせとエラー。
 */
export function ComposerChips({
  inputs,
  attached,
  onPress,
  errorId,
  children,
}: {
  inputs: WorkItemInputs;
  attached: AttachedImages | undefined;
  onPress: (field: ComposerField) => void;
  errorId: (field: ErrorField) => string;
  children: ReactNode;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const chips = chipsOf(inputs, attached?.images.length);
  const press = (field: ComposerField, button: HTMLButtonElement) => {
    // iOS は、押したボタンへフォーカスを移さない。どこにもなければ、面を閉じたときの戻り先がないので、札へ移しておく。
    if (document.activeElement === document.body) button.focus();
    if (field === "images") fileInput.current?.click();
    else onPress(field);
  };

  return (
    <div className="border-t border-border">
      <div className="px-5 text-sm">
        {children}
        <ChipErrors chips={chips} inputs={inputs} errorId={errorId} />
      </div>
      <ul
        role="list"
        aria-label="タスクの項目"
        className="flex gap-2 overflow-x-auto overscroll-x-contain px-4 py-2.5 [scrollbar-width:none]"
      >
        {chips.map((chip) => (
          <li key={chip.field} className="flex shrink-0">
            <FieldChip
              chip={chip}
              inputs={inputs}
              errorId={errorId}
              // 画像の札は、画像を外した後のフォーカスの移し先になる。
              ref={chip.field === "images" ? attached?.buttonRef : undefined}
              aria-haspopup={chip.field === "images" ? undefined : "dialog"}
              onClick={(event) => press(chip.field, event.currentTarget)}
            />
          </li>
        ))}
      </ul>
      {attached !== undefined && (
        <ImageFileInput inputRef={fileInput} attached={attached} />
      )}
    </div>
  );
}
