import { CircleCheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useId, useRef } from "react";
import { Shortcut } from "@/client/components/shortcut";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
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
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  CHECK_SPRING,
  EASE_OUT,
  SELECTION_FADE,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { cn } from "@/client/lib/utils";

// ui の DialogContent の基本のクラスから、CSS の動き(animate-*、fade-*、zoom-*、duration-200)を除いたもの。
// 開閉は motion で動かすため、CSS の動きが重ならないようにする。
const DIALOG_CONTENT_BASE =
  "fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none sm:max-w-lg";

// Button の transition-all は、motion が書く opacity と transform に重なり、動きを二重にする。色だけに絞る。
const MOTION_BUTTON_TRANSITION =
  "transition-[color,background-color,box-shadow]";

type ViewportStyle = Record<`--${string}`, string>;

/** 欄の下のエラー。高さごと出し入れして、下の欄を滑らかに押し下げる。 */
function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {message !== undefined && (
        // 文が別の文に替わるときは、箱を残して文字だけが替わる。
        <m.div
          className="overflow-hidden"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
        >
          {/* 欄との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
          <p id={id} className="pt-2 text-[13px] text-destructive">
            {message}
          </p>
        </m.div>
      )}
    </AnimatePresence>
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
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりにタイトルへ移す。
    if (mounted.current) focusTitle();
    mounted.current = true;
    // 開閉が変わったときだけ動かす。focusTitle は描画のたびに作り直されるので、依存に入れない。
  }, [open]);
  const apple = isApplePlatform(navigator.userAgent);
  const reduceMotion = usePrefersReducedMotion();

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
      {/* 閉じたときは、AnimatePresence が閉じる動きを終えてから外す。Radix の onCloseAutoFocus は外れたときに呼ばれる。 */}
      <AnimatePresence
        onExitComplete={() => {
          mounted.current = false;
        }}
      >
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.2, ease: EASE_OUT },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.15, ease: EASE_OUT },
                }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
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
            >
              <m.div
                style={style}
                // 縦に中央寄せだと、エラーの文が出るたびにダイアログ全体が上下に動く。上端を固定する。
                // スマホの幅では、見えている範囲いっぱいに広げる。
                // Tailwind の translate-* は CSS の translate を、motion は transform を使うので、両方が効く。
                className={cn(
                  DIALOG_CONTENT_BASE,
                  "flex flex-col gap-0 p-0 sm:top-[8vh] sm:max-h-[84vh] sm:max-w-xl sm:translate-y-0 max-sm:top-[var(--viewport-top,0px)] max-sm:left-0 max-sm:h-[var(--viewport-height,100dvh)] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0",
                )}
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{
                  opacity: 1,
                  scale: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  // 動きを減らす設定では、motion は大きさを動かさずに終わりの値へすぐ移す。
                  // 閉じ始めに一瞬で縮んで見えないよう、大きさを変えない。
                  ...(reduceMotion ? {} : { scale: 0.98 }),
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <form
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    void form.save();
                  }}
                  onKeyDown={(event) => {
                    if (!isSaveShortcut(event.nativeEvent, apple, paletteOpen))
                      return;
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
                    <div>
                      <div className="grid gap-2">
                        <Label htmlFor={titleId}>タイトル</Label>
                        <Input
                          id={titleId}
                          ref={(input) => {
                            elements.title = input;
                          }}
                          value={values.title}
                          onChange={(event) =>
                            form.setTitle(event.target.value)
                          }
                          onKeyDown={(event) => {
                            const native = event.nativeEvent;
                            if (event.key !== "Enter" || isComposing(native))
                              return;
                            // Enter で保存しない(フォームの暗黙の送信を止める)。説明の欄へ移る。
                            event.preventDefault();
                            if (isPlainEnter(native))
                              elements.description?.focus();
                          }}
                          aria-invalid={
                            errors.fields.title !== undefined || undefined
                          }
                          aria-describedby={describedBy("title")}
                          enterKeyHint="next"
                          autoComplete="off"
                          placeholder="例: パスワードを再設定できるようにする"
                        />
                      </div>
                      <FieldError
                        id={errorId("title")}
                        message={errors.fields.title}
                      />
                    </div>

                    <div>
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
                      </div>
                      <FieldError
                        id={errorId("kind")}
                        message={errors.fields.kind}
                      />
                    </div>

                    <div>
                      <div className="grid gap-2">
                        <Label htmlFor={descriptionId}>
                          説明
                          <span className="font-normal text-muted-foreground">
                            任意
                          </span>
                        </Label>
                        <Textarea
                          id={descriptionId}
                          ref={(textarea) => {
                            elements.description = textarea;
                          }}
                          value={values.description}
                          onChange={(event) =>
                            form.setDescription(event.target.value)
                          }
                          aria-invalid={
                            errors.fields.description !== undefined || undefined
                          }
                          aria-describedby={describedBy("description")}
                          placeholder="背景、やってほしいこと、完了の条件など。Markdown で書けます。"
                          className="max-h-[min(28rem,45dvh)] min-h-40"
                        />
                      </div>
                      <FieldError
                        id={errorId("description")}
                        message={errors.fields.description}
                      />
                    </div>
                  </div>

                  <div className="relative flex items-center gap-3 border-t border-border px-6 py-3">
                    {/* 消える「破棄」を流れから外す。右の文が、消え終わるのを待たずに滑り始められる。 */}
                    <AnimatePresence initial={false} mode="popLayout">
                      {!isBlankForm(values) && (
                        <Button
                          asChild
                          variant="ghost"
                          disabled={form.saving}
                          onClick={() => {
                            // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
                            form.discard();
                            setOpen(false);
                          }}
                          className={`-ml-4 shrink-0 text-muted-foreground ${MOTION_BUTTON_TRANSITION}`}
                        >
                          <m.button
                            type="button"
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            // 消える間は押せないようにする。
                            exit={{
                              opacity: 0,
                              // 動きを減らす設定では、一瞬で縮んで見えないよう、大きさを変えない。
                              ...(reduceMotion ? {} : { scale: 0.96 }),
                              pointerEvents: "none",
                            }}
                            transition={SELECTION_FADE}
                            {...tapMotion(reduceMotion)}
                          >
                            破棄
                          </m.button>
                        </Button>
                      )}
                    </AnimatePresence>
                    {/* 左の「破棄」が出入りして幅が変わるとき、文が飛ばずに滑って移るよう、位置だけを動かす。 */}
                    <m.div
                      layout="position"
                      transition={SELECTION_SLIDE}
                      className="min-w-0 flex-1 text-sm"
                    >
                      {/* 読み上げに伝える領域は、知らせる前から置いておく。 */}
                      <p
                        role="status"
                        className="truncate text-muted-foreground"
                      >
                        {/* 知らせが続けて替わるときは、前の文が消えてから新しい文を出す。並んで見える間に、位置が飛ぶのを防ぐ。 */}
                        <AnimatePresence initial={false} mode="wait">
                          {notice !== undefined && (
                            <m.span
                              key={notice.id}
                              className="inline-flex max-w-full items-center gap-1.5"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.2, ease: EASE_OUT }}
                            >
                              <m.span
                                className="inline-flex shrink-0"
                                initial={{ scale: 0 }}
                                animate={{ scale: 1 }}
                                transition={CHECK_SPRING}
                              >
                                <CircleCheckIcon className="size-4 text-primary-text" />
                              </m.span>
                              <span className="truncate">
                                「{notice.title}」を追加しました
                              </span>
                            </m.span>
                          )}
                        </AnimatePresence>
                      </p>
                      <p role="alert" className="text-destructive">
                        {errors.form !== undefined && (
                          <span key={form.failures}>{errors.form}</span>
                        )}
                      </p>
                    </m.div>
                    <Button
                      asChild
                      className={`relative shrink-0 ${MOTION_BUTTON_TRANSITION}`}
                    >
                      <m.button
                        type="submit"
                        {...tapMotion(reduceMotion)}
                        aria-busy={form.saving || undefined}
                      >
                        {/* 保存が続く間は、文字を不透明度 0 にするだけにする。幅が残るので、ボタンの幅が変わらない。 */}
                        <m.span
                          className="inline-flex items-center gap-2"
                          initial={false}
                          animate={{ opacity: form.pending ? 0 : 1 }}
                          transition={SELECTION_FADE}
                        >
                          追加
                          <span
                            aria-hidden="true"
                            className="max-sm:hidden [&_[data-slot=kbd]]:bg-primary-foreground/15 [&_[data-slot=kbd]]:text-primary-foreground"
                          >
                            <Shortcut letter="↵" />
                          </span>
                        </m.span>
                        {/* 見えない文字は読み上げに残るので、保存中であることを足して伝える。 */}
                        {form.pending && (
                          <span className="sr-only"> 保存中</span>
                        )}
                        <AnimatePresence initial={false}>
                          {form.pending && (
                            <m.span
                              aria-hidden="true"
                              className="absolute inset-0 grid place-items-center"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={SELECTION_FADE}
                            >
                              <Loader2Icon className="size-4 animate-spin" />
                            </m.span>
                          )}
                        </AnimatePresence>
                      </m.button>
                    </Button>
                  </div>
                </form>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
