import { useId } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { SettingRow } from "@/client/components/setting-row";
import { SettingSaveArea } from "@/client/components/setting-save-area";
import { Button } from "@/client/components/ui/button";
import { Textarea } from "@/client/components/ui/textarea";
import {
  type SettingsSaveFailure,
  updateFactorySettings,
} from "@/client/features/factory/api/factory-api";
import { commitSignatureFailureMessages } from "@/client/features/factory/lib/setting-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";

/**
 * 「コミットの署名」の行。複数行の欄と「既定に戻す」を置く。
 *
 * 保存の決まりは、「Issue と PR のラベル」の欄にそろえる(`useSavedTextField`、`SettingSaveArea`)。ただし、Enter は改行なので、保存はボタンだけで行う。
 * 「既定に戻す」は、欄に既定の値を入れて前のエラーを消すだけで、「保存」を押すまで保存しない。
 * `signature` は保存済みの署名、`defaultSignature` はサーバーが返した既定の署名。
 */
export function CommitSignatureRow({
  signature,
  defaultSignature,
}: {
  signature: string;
  defaultSignature: string;
}) {
  const rowTitleId = useId();
  const errorId = useId();
  const formErrorId = useId();
  const field = useSavedTextField<SettingsSaveFailure, HTMLTextAreaElement>({
    loaded: signature,
    save: (text) => updateFactorySettings({ commitSignature: text }),
    failureMessages: commitSignatureFailureMessages,
  });
  const invalid = field.errors.fields.value !== undefined;
  const isDefault = field.text === defaultSignature;

  return (
    <SettingRow
      labelId={rowTitleId}
      title="コミットの署名"
      description="ファクトリーが関わったコミットの末尾に付ける文です。変えた署名は、その後に始まった実行から使います。"
      layout="stack"
    >
      <form
        noValidate
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          void field.save();
        }}
      >
        <Textarea
          ref={field.inputRef}
          aria-labelledby={rowTitleId}
          value={field.text}
          onChange={(event) => field.setText(event.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="max-h-[min(24rem,45dvh)] min-w-0"
        />
        <SettingSaveArea
          titleId={rowTitleId}
          form={field}
          beside={
            <>
              <FieldError id={errorId} message={field.errors.fields.value} />
              <FieldError id={formErrorId} message={field.errors.form} />
              {/* 押すと既定の値になって押せなくなる。フォーカスが行き場を失わないよう、disabled ではなく aria-disabled にする。 */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30"
                aria-disabled={isDefault || undefined}
                onClick={() => {
                  if (!isDefault) field.replaceText(defaultSignature);
                }}
              >
                既定に戻す
              </Button>
            </>
          }
        />
      </form>
    </SettingRow>
  );
}
