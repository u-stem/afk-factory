import { useId } from "react";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { DescriptionField } from "@/client/features/work-items/components/description-field";
import { FieldError } from "@/client/features/work-items/components/form-feedback";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import type {
  ErrorField,
  FormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { isPlainEnter } from "@/client/features/work-items/lib/keyboard";
import { isComposing } from "@/client/lib/keyboard";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";

/**
 * 作業項目の入力の欄の組。タイトル、種別、説明と、それぞれの下のエラーを並べる。
 *
 * 追加と編集のダイアログが、枠の本文に置く。
 * 欄の要素は、描画のたびに `elements` へ登録する。フォーカスを移す先にするため。
 */
export function WorkItemFields({
  values,
  errors,
  elements,
  tabs,
  onTitleChange,
  onKindChange,
  onDescriptionChange,
}: {
  values: WorkItemFormValues;
  errors: FormErrors;
  elements: FormElements;
  tabs: DescriptionTabs;
  onTitleChange: (title: string) => void;
  onKindChange: (kind: string) => void;
  onDescriptionChange: (description: string) => void;
}) {
  const id = useId();
  const ids = {
    title: `${id}-title`,
    kindLabel: `${id}-kind`,
    description: `${id}-description`,
    error: (field: ErrorField) => `${id}-${field}-error`,
  };
  const describedBy = (field: ErrorField) =>
    errors.fields[field] === undefined ? undefined : ids.error(field);

  return (
    <>
      <div>
        <div className="grid gap-2">
          <Label htmlFor={ids.title}>タイトル</Label>
          <Input
            id={ids.title}
            ref={(input) => {
              elements.title = input;
            }}
            value={values.title}
            onChange={(event) => onTitleChange(event.target.value)}
            onKeyDown={(event) => {
              const native = event.nativeEvent;
              if (event.key !== "Enter" || isComposing(native)) return;
              // Enter で保存しない(フォームの暗黙の送信を止める)。説明の欄へ移る。
              event.preventDefault();
              if (!isPlainEnter(native)) return;
              if (tabs.tab === "write") elements.description?.focus();
              else tabs.showTab("write");
            }}
            aria-invalid={errors.fields.title !== undefined || undefined}
            aria-describedby={describedBy("title")}
            enterKeyHint="next"
            autoComplete="off"
            placeholder="例: パスワードを再設定できるようにする"
          />
        </div>
        <FieldError id={ids.error("title")} message={errors.fields.title} />
      </div>

      <div>
        <div className="grid gap-2">
          <span id={ids.kindLabel} className="text-sm leading-none font-medium">
            種別
          </span>
          <KindPicker
            ref={(group) => {
              elements.kind = group;
            }}
            value={values.kind}
            onChange={onKindChange}
            labelledBy={ids.kindLabel}
            errorId={describedBy("kind")}
          />
        </div>
        <FieldError id={ids.error("kind")} message={errors.fields.kind} />
      </div>

      <div>
        <DescriptionField
          tabs={tabs}
          id={ids.description}
          label={
            <Label htmlFor={ids.description}>
              説明
              <span className="font-normal text-muted-foreground">任意</span>
            </Label>
          }
          value={values.description}
          onChange={onDescriptionChange}
          textareaRef={(textarea) => {
            elements.description = textarea;
          }}
          invalid={errors.fields.description !== undefined}
          describedBy={describedBy("description")}
          placeholder="背景、やってほしいこと、完了の条件など。Markdown で書けます。"
        />
        <FieldError
          id={ids.error("description")}
          message={errors.fields.description}
        />
      </div>
    </>
  );
}
