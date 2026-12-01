import { CircleCheckIcon, XIcon } from "lucide-react";
import { type CSSProperties, useEffect, useId, useRef } from "react";
import { Shortcut } from "@/client/components/shortcut";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Textarea } from "@/client/components/ui/textarea";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import { isBlankForm } from "@/client/features/work-items/hooks/add-form";
import {
  isComposing,
  isPlainEnter,
  isSaveShortcut,
} from "@/client/features/work-items/hooks/keyboard";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useVisualViewport } from "@/client/features/work-items/hooks/use-visual-viewport";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { isApplePlatform } from "@/client/lib/shortcut";

type ViewportStyle = CSSProperties & Record<`--${string}`, string>;

function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  if (message === undefined) return null;
  return (
    <p id={id} className="text-[13px] text-destructive">
      {message}
    </p>
  );
}

/**
 * 作業項目を追加するダイアログ。一覧の右上のボタンか、コマンドパレットから開く。
 *
 * 保存した後も開いたままにし、入力を空に戻して、続けて次の項目を書けるようにする。
 * スマホの幅では画面いっぱいに広げ、保存ボタンをキーボードの上の下端に固定する。
 */
export function AddWorkItemDialog() {
  const { open, setOpen, restoreFocus, focusRequests } = useAddWorkItemDialog();
  const form = useAddWorkItemForm(open);
  const { open: paletteOpen } = useCommandPalette();
  const viewport = useVisualViewport(open);
  const id = useId();
  const titleId = `${id}-title`;
  const kindLabelId = `${id}-kind`;
  const descriptionId = `${id}-description`;
  const errorId = (field: string) => `${id}-${field}-error`;
  const { values, errors, notice, elements } = form;
  const { focusTitle } = form;
  const handledRequests = useRef(focusRequests);
  // 開いたまま「項目を追加」を選ばれたときは、パレットが閉じた後に、タイトルへ移す。
  useEffect(() => {
    if (paletteOpen || focusRequests === handledRequests.current) return;
    handledRequests.current = focusRequests;
    focusTitle();
  });
  const apple = isApplePlatform(navigator.userAgent);

  // スマホの幅のときだけ、CSS がこの値で高さと位置を決める。
  const style: ViewportStyle =
    viewport === undefined
      ? {}
      : {
          "--viewport-height": `${viewport.height}px`,
          "--viewport-top": `${viewport.top}px`,
        };

  const describedBy = (field: "title" | "kind" | "description") =>
    errors.fields[field] === undefined ? undefined : errorId(field);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        style={style}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          form.focusTitle();
        }}
        onCloseAutoFocus={(event) => {
          // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。開く前の要素へ自分で戻す。
          event.preventDefault();
          // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
          // 破棄した入力も、ここで空に戻る。
          form.resetAfterClose();
          restoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          // 変換を取り消す Esc で、ダイアログを閉じない。
          if (isComposing(event)) event.preventDefault();
        }}
        // 縦に中央寄せだと、エラーの文が出るたびにダイアログ全体が上下に動く。上端を固定する。
        // スマホの幅では、見えている範囲いっぱいに広げる。
        className="flex flex-col gap-0 p-0 sm:top-[8vh] sm:max-h-[84vh] sm:max-w-xl sm:translate-y-0 max-sm:top-[var(--viewport-top,0px)] max-sm:left-0 max-sm:h-[var(--viewport-height,100dvh)] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0"
      >
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void form.save();
          }}
          onKeyDown={(event) => {
            if (!isSaveShortcut(event.nativeEvent, apple, paletteOpen)) return;
            event.preventDefault();
            void form.save();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex items-start gap-3 px-6 pt-5 pb-4">
            <div className="grid min-w-0 flex-1 gap-1.5">
              <DialogTitle className="text-lg leading-tight font-semibold">
                作業項目を追加
              </DialogTitle>
              <DialogDescription>
                質問されなくても進められるように書きます。
              </DialogDescription>
            </div>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="閉じる"
                className="-mt-1 -mr-2 shrink-0 text-muted-foreground"
              >
                <XIcon />
              </Button>
            </DialogClose>
          </div>

          <div className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto px-6 pt-1 pb-6">
            <div className="grid gap-2">
              <Label htmlFor={titleId}>タイトル</Label>
              <Input
                id={titleId}
                ref={(input) => {
                  elements.title = input;
                }}
                value={values.title}
                onChange={(event) => form.setTitle(event.target.value)}
                onKeyDown={(event) => {
                  const native = event.nativeEvent;
                  if (event.key !== "Enter" || isComposing(native)) return;
                  // Enter で保存しない(フォームの暗黙の送信を止める)。説明の欄へ移る。
                  event.preventDefault();
                  if (isPlainEnter(native)) elements.description?.focus();
                }}
                aria-invalid={errors.fields.title !== undefined || undefined}
                aria-describedby={describedBy("title")}
                enterKeyHint="next"
                autoComplete="off"
                placeholder="例: パスワードを再設定できるようにする"
              />
              <FieldError id={errorId("title")} message={errors.fields.title} />
            </div>

            <div className="grid gap-2">
              <span
                id={kindLabelId}
                className="text-sm leading-none font-medium"
              >
                種別
              </span>
              <KindPicker
                ref={(group) => {
                  elements.kind = group;
                }}
                value={values.kind}
                onChange={form.setKind}
                labelledBy={kindLabelId}
                errorId={describedBy("kind")}
              />
              <FieldError id={errorId("kind")} message={errors.fields.kind} />
            </div>

            <div className="grid gap-2">
              <Label htmlFor={descriptionId}>
                説明
                <span className="font-normal text-muted-foreground">任意</span>
              </Label>
              <Textarea
                id={descriptionId}
                ref={(textarea) => {
                  elements.description = textarea;
                }}
                value={values.description}
                onChange={(event) => form.setDescription(event.target.value)}
                aria-invalid={
                  errors.fields.description !== undefined || undefined
                }
                aria-describedby={describedBy("description")}
                placeholder="背景、やってほしいこと、完了の条件など。Markdown で書けます。"
                className="max-h-[min(28rem,45dvh)] min-h-40"
              />
              <FieldError
                id={errorId("description")}
                message={errors.fields.description}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 border-t border-border px-6 py-3">
            {!isBlankForm(values) && (
              <Button
                type="button"
                variant="ghost"
                disabled={form.saving}
                onClick={() => {
                  // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
                  form.discard();
                  setOpen(false);
                }}
                className="-ml-4 shrink-0 text-muted-foreground"
              >
                破棄
              </Button>
            )}
            <div className="min-w-0 flex-1 text-sm">
              {/* 読み上げに伝える領域は、知らせる前から置いておく。 */}
              <p role="status" className="truncate text-muted-foreground">
                {notice !== undefined && (
                  <span
                    key={notice.id}
                    className="inline-flex max-w-full items-center gap-1.5 duration-300 animate-in fade-in"
                  >
                    <CircleCheckIcon className="size-4 shrink-0 text-primary-text" />
                    <span className="truncate">
                      「{notice.title}」を追加しました
                    </span>
                  </span>
                )}
              </p>
              <p role="alert" className="text-destructive">
                {errors.form !== undefined && (
                  <span key={form.failures}>{errors.form}</span>
                )}
              </p>
            </div>
            <Button type="submit" className="shrink-0">
              追加
              <span
                aria-hidden="true"
                className="max-sm:hidden [&_[data-slot=kbd]]:bg-primary-foreground/15 [&_[data-slot=kbd]]:text-primary-foreground"
              >
                <Shortcut letter="↵" />
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
