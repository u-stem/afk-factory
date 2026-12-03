import { useId } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type { useProductNameForm } from "@/client/features/products/hooks/use-product-name-form";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { isComposing, isSaveShortcut } from "@/client/lib/keyboard";
import { isApplePlatform } from "@/client/lib/shortcut";

/**
 * 名前だけを入力するダイアログ。プロダクトの追加と、名前の変更が使う。
 *
 * 説明のプレビュー、下書き、続けて追加は付けない。
 * 名前の欄の Enter と、⌘ + Enter(Apple 以外は Ctrl + Enter)で保存する。変換中の Enter では保存しない。
 */
export function ProductNameDialog({
  open,
  onOpenChange,
  title,
  description,
  saveLabel,
  form,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  saveLabel: string;
  form: ReturnType<typeof useProductNameForm>;
}) {
  const id = useId();
  const inputId = `${id}-name`;
  const errorId = `${id}-name-error`;
  const { open: paletteOpen } = useCommandPalette();
  const nameError = form.errors.fields.name;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      {...form.dialogProps}
      onSubmit={() => {
        void form.save();
      }}
      onKeyDown={(event) => {
        // Enter だけの保存は、フォームの暗黙の送信が受け持つ。ここでは ⌘ + Enter を受ける。
        const apple = isApplePlatform(navigator.userAgent);
        if (!isSaveShortcut(event.nativeEvent, apple, paletteOpen)) return;
        event.preventDefault();
        void form.save();
      }}
      footer={
        <>
          <FooterMessageRow
            key={form.session}
            visible={form.errors.form !== undefined}
          >
            <FormAlert message={form.errors.form} failures={form.failures} />
          </FooterMessageRow>
          <div className="ml-auto flex shrink-0 items-center">
            <SaveButton
              label={saveLabel}
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <div>
        <div className="grid gap-2">
          <Label htmlFor={inputId}>名前</Label>
          <Input
            id={inputId}
            ref={form.inputRef}
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
            onKeyDown={(event) => {
              // 変換を確定する Enter で、フォームを送らない。
              if (event.key === "Enter" && isComposing(event.nativeEvent)) {
                event.preventDefault();
              }
            }}
            aria-invalid={nameError !== undefined || undefined}
            aria-describedby={nameError === undefined ? undefined : errorId}
            enterKeyHint="done"
            autoComplete="off"
          />
        </div>
        <FieldError key={form.session} id={errorId} message={nameError} />
      </div>
    </FormDialog>
  );
}
