import type { ReactNode } from "react";

import { FieldError, FieldHint } from "@/client/components/form-feedback";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { isPlainEnter } from "@/client/features/work-items/lib/keyboard";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";
import { FIELD_LABELS } from "@/shared/work-item-labels";

// 枠のない入力欄。高さは、中身に合わせて伸びる。
const PLAIN_TEXT =
  "field-sizing-content block w-full resize-none bg-transparent wrap-anywhere outline-none placeholder:text-muted-foreground/80";

/**
 * スマホの入力の画面の本文。題と説明を、枠なしで、1枚の紙のように書く。
 *
 * ほかの欄は、下に並ぶ札(`ComposerChips`)から選ぶ。
 * 説明の欄は、残りの高さを使う。空いている所のどこを押しても、書き始められるようにするため。
 * 題は折り返して、終わりまで見せる。改行は入れさせない。
 *
 * @param description 説明の欄に見せる文(`useComposer`)。
 * @param hint 説明が空の間に、薄く出す案内。
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param children 説明の下に置くもの(画像の並びと、足す前の確かめの結果)。
 */
export function WorkItemComposer({
  inputs,
  description,
  hint,
  errorId,
  children,
}: {
  inputs: WorkItemInputs;
  description: string;
  hint: string;
  errorId: (field: ErrorField) => string;
  children: ReactNode;
}) {
  const { values, errors, elements, session, questionLockedNote } = inputs;
  const locked = questionLockedNote !== undefined;
  const noteId = `${errorId("title")}-note`;
  const invalid = (field: ErrorField) =>
    errors.fields[field] === undefined
      ? {}
      : { "aria-invalid": true, "aria-describedby": errorId(field) };
  return (
    <div className="flex min-h-full flex-col">
      <textarea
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
          inputs.onTitleChange(event.target.value.replaceAll(/\s*\n\s*/g, " "))
        }
        onKeyDown={(event) => {
          const native = event.nativeEvent;
          if (event.key !== "Enter" || isComposing(native)) return;
          event.preventDefault();
          if (isPlainEnter(native)) elements.description?.focus();
        }}
        {...invalid("title")}
        {...(locked ? { "aria-describedby": noteId } : {})}
        enterKeyHint="next"
        autoComplete="off"
        className={cn(PLAIN_TEXT, "text-2xl leading-snug font-bold")}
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
      {!locked && (
        <textarea
          ref={(textarea) => {
            elements.description = textarea;
          }}
          aria-label={FIELD_LABELS.description}
          placeholder={hint}
          value={description}
          onChange={(event) => inputs.onDescriptionChange(event.target.value)}
          {...invalid("description")}
          className={cn(
            PLAIN_TEXT,
            "mt-3 min-h-24 shrink-0 grow basis-auto text-[17px] leading-relaxed",
          )}
        />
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
