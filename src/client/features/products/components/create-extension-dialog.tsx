import { useId } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { TextParts } from "@/client/components/text-parts";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { WrappedText } from "@/client/components/wrapped-text";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { useCreateExtensionForm } from "@/client/features/products/hooks/use-create-extension-form";
import {
  createPlan,
  defaultRepositoryName,
} from "@/client/features/products/lib/create-extension";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isComposing, isSaveShortcut } from "@/client/lib/keyboard";
import { focusMainHeading } from "@/client/lib/main-content";
import { isApplePlatform } from "@/client/lib/shortcut";

// 作って結んだ後に、フォーカスを移す先。結んだ行のリンクで、目印は extension-section.tsx の `data-extension-link`。
// 押した「新しく作る」は、結ぶと画面から消えるので、フォーカスの戻し先にならない。
function focusExtensionLink() {
  const link = document.querySelector<HTMLElement>("[data-extension-link]");
  if (link === null) focusMainHeading();
  else link.focus({ preventScroll: true });
}

/**
 * 拡張リポジトリを新しく作るダイアログ。プロダクトの設定の画面の「拡張リポジトリ」の箱の「新しく作る」から開く。
 *
 * 名前の欄は1つで、`名前`(利用者のアカウントの下)か `組織/名前` を打つ。公開の種類と中身は選べない。
 * 「GitHub に作成」を押すと起きることを、欄の下に言う(`createPlan`)。押すまでは何も起きない。
 * 作る間は、閉じられない。GitHub に作ったことを、見落とさないため。
 * 結果ごとの扱いは `useCreateExtensionForm` にある。成功と、作ったが結べなかったときは、ダイアログの外のトーストと、欄の下の知らせで伝える。
 * 名前の欄の Enter と、⌘ + Enter(Apple 以外は Ctrl + Enter)で作る。変換中の Enter では作らない。
 *
 * @param product 作ったリポジトリを結ぶプロダクト。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 * @param onNotLinked 作ったが結べなかったときに、欄の下に出す文を受け取る関数。
 */
export function CreateExtensionDialog({
  product,
  dialog,
  onNotLinked,
}: {
  product: ProductDetail;
  dialog: ReturnType<typeof useScreenDialog>;
  onNotLinked: (notice: string) => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useCreateExtensionForm({
    open,
    productId: product.id,
    productName: product.name,
    close: () => setOpen(false),
    restoreFocus: () => restoreFocusOr(focusExtensionLink),
    discardFocusReturn,
    onNotLinked,
  });
  const id = useId();
  const inputId = `${id}-name`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-name-error`;
  const planId = `${id}-plan`;
  const { open: paletteOpen } = useCommandPalette();
  const nameError = form.errors.fields.name;

  return (
    <FormDialog
      open={open}
      // 作っている間は閉じない。結果を見ないまま閉じて、GitHub に作ったことを見落とさないため。
      onOpenChange={(next) => {
        if (!next && form.saving) return;
        setOpen(next);
      }}
      title="拡張リポジトリを作る"
      description={
        <WrappedText text="GitHub に新しいリポジトリを作り、このプロダクトの拡張リポジトリに設定します。" />
      }
      {...form.dialogProps}
      losesInput={form.name !== defaultRepositoryName(product.name)}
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
              label="GitHub に作成"
              pendingText="作成中"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <div>
        <div className="grid gap-2">
          <Label htmlFor={inputId}>リポジトリの名前</Label>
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
            aria-describedby={
              nameError === undefined ? hintId : `${hintId} ${errorId}`
            }
            enterKeyHint="done"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        {/* 組織に作れることは、打つまで分からない。決まりではなく、使い方の案内として、欄の下に置く。 */}
        <p
          id={hintId}
          className="pt-2 text-note text-pretty text-muted-foreground"
        >
          <WrappedText text="組織に作るときは「組織の名前/リポジトリの名前」の形で入力します。" />
        </p>
        <FieldError key={form.session} id={errorId} message={nameError} />
      </div>
      {/* 押すと起きることを、押す前に、そのまま言う。 */}
      <div
        role="note"
        aria-labelledby={planId}
        className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-note"
      >
        <p id={planId} className="font-medium">
          <WrappedText text="「GitHub に作成」を押すと次のことをします。" />
        </p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground marker:text-muted-foreground/60">
          {createPlan(form.name).map((parts, index) => (
            <li key={index} className="text-pretty">
              <TextParts parts={parts} />
            </li>
          ))}
        </ul>
      </div>
    </FormDialog>
  );
}
