import { useRouter } from "@tanstack/react-router";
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
import { addProduct } from "@/client/features/products/api/products-api";
import { useAddProductDialog } from "@/client/features/products/hooks/use-add-product-dialog";
import { useProductNameForm } from "@/client/features/products/hooks/use-product-name-form";
import { openProductSettings } from "@/client/features/products/hooks/use-settings-arrival";
import { unlinkNextScreen } from "@/client/hooks/use-back-target";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import { isComposing, isSaveShortcut } from "@/client/lib/keyboard";
import { isApplePlatform } from "@/client/lib/shortcut";

/**
 * プロダクトを追加するダイアログ。どの画面からでも開く。
 *
 * 保存に成功したら、一覧を読み直してから閉じ、そのプロダクトの設定の画面へ移る。
 * トーストは出さない。移った先の画面とサイドバーで伝わるため。
 * 移った先の画面では、リポジトリの入力欄がフォーカスを受ける(use-settings-arrival.ts)。
 *
 * 入力は名前だけにする。説明のプレビュー、下書き、続けて追加は付けない。
 * 名前の欄の Enter と、⌘ + Enter(Apple 以外は Ctrl + Enter)で保存する。変換中の Enter では保存しない。
 */
export function AddProductDialog() {
  const router = useRouter();
  const { open, setOpen, restoreFocus, discardFocusReturn, focusRequests } =
    useAddProductDialog();
  const form = useProductNameForm({
    open,
    close: () => setOpen(false),
    restoreFocus,
    discardFocusReturn,
    submit: async (name, { isOpen, closeAfterSuccess }) => {
      const result = await addProduct({ name });
      if (!result.ok) return result;
      // サイドバーに項目が入ってから移る。移った先で、サイドバーの項目が選ばれた状態で出るようにするため。
      // 読み直しに失敗しても、プロダクトはできている。
      await router.invalidate().catch(() => undefined);
      // 保存の途中に閉じられていたら、移らない。閉じた後に、不意に別の画面へ連れて行かないため。
      // 作ったことは、サイドバーに入る項目で伝わる。
      const stillOpen = isOpen();
      // 移るより先に閉じ始める。閉じる動きが終わるまで、保存中の表示を変えないため(useSaveState)。
      // 閉じ終えたときには別の画面にいるので、フォーカスは戻さず、移った先へは枠が移す(useFormDialogLifecycle)。
      closeAfterSuccess();
      if (!stillOpen) return undefined;
      // 設定の画面の「戻る」は、作る前の画面ではなく、作ったプロダクトのページにする。作る前の画面へ戻ると、どのプロダクトの設定かが食い違うため。
      unlinkNextScreen(`/products/${result.id}/settings`);
      // 移った先の設定の画面では、リポジトリの入力欄がフォーカスを受ける。
      await openProductSettings(router, result.id, "repository");
      return undefined;
    },
  });
  // 開いたまま「プロダクトを追加」を選ばれたときは、パレットが閉じた後に、名前の欄へ移す。
  useFocusOnOpenRequest(
    focusRequests,
    () => form.inputRef.current,
    form.focusName,
  );

  const id = useId();
  const inputId = `${id}-name`;
  const errorId = `${id}-name-error`;
  const { open: paletteOpen } = useCommandPalette();
  const nameError = form.errors.fields.name;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="プロダクトを追加"
      description="作ったあと設定のページで GitHub のリポジトリを登録します。"
      {...form.dialogProps}
      losesInput={form.name !== ""}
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
              label="追加"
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
