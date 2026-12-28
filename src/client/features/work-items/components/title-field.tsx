import { FieldError, FieldHint } from "@/client/components/form-feedback";
import { PlainTextarea } from "@/client/components/plain-textarea";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { isPlainEnter } from "@/client/features/work-items/lib/keyboard";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { isComposing } from "@/client/lib/keyboard";
import { FIELD_LABELS } from "@/shared/work-item-labels";

/**
 * タスクの題を、枠なしで書く欄。下に、エラーと、変えられない理由を添える。
 *
 * 折り返して、終わりまで見せる。改行は入れさせず、Enter で説明へ移る。
 * 開き直しても作り直さない。開いたときにフォーカスを置く欄で、作り直すとフォーカスが外れるため。
 *
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param onEnter Enter を押したときに、説明へ移る関数。
 * @param className 文字の大きさ。
 */
export function TitleField({
  inputs: {
    values,
    errors,
    elements,
    session,
    questionLockedNote,
    onTitleChange,
  },
  errorId,
  onEnter,
  className,
}: {
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
  onEnter: () => void;
  className: string;
}) {
  const noteId = `${errorId("title")}-note`;
  const locked = questionLockedNote !== undefined;
  const invalid = errors.fields.title !== undefined;
  return (
    <>
      <PlainTextarea
        ref={(textarea) => {
          elements.title = textarea;
        }}
        rows={1}
        aria-label={FIELD_LABELS.title}
        placeholder={FIELD_LABELS.title}
        value={values.title}
        readOnly={locked}
        // 貼り付けた文の改行は、空白にする。題は1行の文である。
        onChange={(event) =>
          onTitleChange(event.target.value.replaceAll(/\s*\n\s*/g, " "))
        }
        onKeyDown={(event) => {
          const native = event.nativeEvent;
          if (event.key !== "Enter" || isComposing(native)) return;
          event.preventDefault();
          if (isPlainEnter(native)) onEnter();
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={
          locked ? noteId : invalid ? errorId("title") : undefined
        }
        enterKeyHint="next"
        autoComplete="off"
        className={className}
      />
      <FieldError
        key={session}
        id={errorId("title")}
        message={errors.fields.title}
      />
      <FieldHint
        key={`question-${session}`}
        id={noteId}
        message={questionLockedNote}
      />
    </>
  );
}
