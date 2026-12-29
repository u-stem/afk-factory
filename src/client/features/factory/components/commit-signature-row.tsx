import { useId } from "react";

import { FieldError, SaveButton } from "@/client/components/form-feedback";
import { SettingRow } from "@/client/components/setting-row";
import { Button } from "@/client/components/ui/button";
import { Textarea } from "@/client/components/ui/textarea";
import {
  type SettingsSaveFailure,
  updateFactorySettings,
} from "@/client/features/factory/api/factory-api";
import { commitSignatureFailureMessages } from "@/client/features/factory/lib/setting-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";

/**
 * 「コミットの署名」の行。複数行の欄と「保存」と「既定に戻す」を置く。
 *
 * 欄と「保存」の形と振る舞いは、「Issue と PR のラベル」の欄にそろえる(`useSavedTextField`)。ただし、Enter は改行なので、保存はボタンだけで行う。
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
        className="min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          void field.save();
        }}
      >
        {/* 欄は何行にも伸びるので、「保存」は、欄の横の上端に揃える。 */}
        <div className="flex items-start gap-2">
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
            className="max-h-[min(24rem,45dvh)] min-w-0 flex-1"
          />
          <SaveButton
            label="保存"
            saving={field.saving}
            pending={field.pending}
            saved={field.saved}
            showShortcut={false}
            quiet={!field.dirty}
          />
        </div>
        <FieldError id={errorId} message={field.errors.fields.value} />
        {/* 欄に結べないエラー(通信の失敗)も、欄の下に出す。保存の操作(「保存」)が、欄の横にあるため。 */}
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
        {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
        <p aria-live="polite" className="sr-only">
          <span key={field.announcement?.key}>{field.announcement?.text}</span>
        </p>
      </form>
    </SettingRow>
  );
}
