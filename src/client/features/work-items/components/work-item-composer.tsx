import type { ReactNode } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { DescriptionField } from "@/client/features/work-items/components/description-field";
import { TitleField } from "@/client/features/work-items/components/title-field";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";

/**
 * スマホの入力の画面の本文。題と説明を、枠なしで、1枚の紙のように書く。
 *
 * ほかの欄は、下に並ぶ札(`ComposerChips`)から選ぶ。
 * 題も、説明と一緒に流す。キーボードが出ている間は、見える高さが足りないため。
 *
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param children 説明の下に置くもの(画像の並び)。
 */
export function WorkItemComposer({
  inputs,
  errorId,
  children,
}: {
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
  children: ReactNode;
}) {
  const { errors, elements, session, questionLockedNote } = inputs;
  return (
    <div className="flex min-h-full flex-col">
      <TitleField
        inputs={inputs}
        errorId={errorId}
        onEnter={() => focusInput(elements.description)}
        className="text-2xl leading-snug font-bold"
      />
      {questionLockedNote === undefined && (
        <DescriptionField inputs={inputs} errorId={errorId} className="mt-3" />
      )}
      <FieldError
        key={`description-${session}`}
        id={errorId("description")}
        message={errors.fields.description}
      />
      {children}
    </div>
  );
}
