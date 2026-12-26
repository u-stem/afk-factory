import { XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import {
  AlertDialog as AlertDialogPrimitive,
  Dialog as DialogPrimitive,
} from "radix-ui";
import {
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Phrases } from "@/client/components/phrases";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Skeleton } from "@/client/components/ui/skeleton";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import { useRemoveWorkItemImage } from "@/client/features/work-items/hooks/use-remove-work-item-image";
import { useWorkItemImage } from "@/client/features/work-items/hooks/use-work-item-image";
import {
  imageFailuresText,
  imageLoadFailedText,
  imageName,
} from "@/client/features/work-items/lib/work-item-images";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isFocusLost } from "@/client/lib/main-content";
import {
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";

// 小さい画像の枠。読み込み中も同じ大きさで場所を取り、画像が出たときに下の内容が跳ばないようにする。
const FRAME =
  "block size-32 overflow-hidden rounded-lg border border-border bg-muted/40";

// 読む間の表示。手元のサーバーから読むので、骨組みは、待ちが続いたときだけ出す。
function LoadingImage() {
  const waitedLong = usePendingDelay(true);
  return (
    <div aria-busy="true" className={FRAME}>
      {waitedLong && (
        <>
          <span className="sr-only">読み込んでいます</span>
          <Skeleton aria-hidden="true" className="size-full" />
        </>
      )}
    </div>
  );
}

// 広げた画像。開閉の動きは、画面の見本を大きく開くダイアログ(`design-mockup-view.tsx`)と揃える。
function LargeImageDialog({
  name,
  url,
  open,
  onOpenChange,
  removeRef,
  onRemove,
  onClosed,
}: {
  name: string;
  url: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  removeRef: RefObject<HTMLButtonElement | null>;
  onRemove: () => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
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
              aria-describedby={undefined}
              onPointerDownOutside={(event) => {
                // Radix は、押したことを遅らせて伝える。上に出した確認のボタンを押すと、確認が閉じた後に、
                // この画像の外を押したものとして届くので、画像まで閉じないようにする。
                const { target } = event.detail.originalEvent;
                if (
                  target instanceof Element &&
                  target.closest('[role="alertdialog"]') !== null
                ) {
                  event.preventDefault();
                }
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                onClosed();
              }}
            >
              <m.div
                className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[50rem] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-4 shadow-lg outline-none"
                initial={{ opacity: 0, y: 8 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <div className="flex items-center gap-3">
                  <DialogTitle className="min-w-0 flex-1 text-sm font-medium">
                    {name}
                  </DialogTitle>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="閉じる"
                      className="-mr-1 shrink-0 text-muted-foreground"
                    >
                      <XIcon />
                    </Button>
                  </DialogClose>
                </div>
                <img
                  src={url}
                  alt={name}
                  className="mx-auto min-h-0 max-w-full object-contain"
                />
                <div className="flex justify-end">
                  <Button
                    ref={removeRef}
                    type="button"
                    variant="outline"
                    onClick={onRemove}
                  >
                    この画像を外す
                  </Button>
                </div>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

// 外す前の確認。開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。外す操作を、Enter の押し間違えで選ばないため。
function RemoveImageDialog({
  name,
  open,
  onCancel,
  onConfirm,
  onClosed,
}: {
  name: string;
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onClosed: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-pretty">
            <Phrases text={`${name}を外しますか？`} />
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            <Phrases text="外した画像は元に戻せません。" />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogPrimitive.Cancel asChild>
            <Button
              asChild
              variant="outline"
              className={MOTION_BUTTON_TRANSITION}
            >
              <m.button type="button" {...tapMotion(reduceMotion)}>
                キャンセル
              </m.button>
            </Button>
          </AlertDialogPrimitive.Cancel>
          {/* `Action` は使わない。押すと `onOpenChange` も呼び、キャンセルと見分けられないため。 */}
          <Button
            asChild
            variant="destructive"
            className={MOTION_BUTTON_TRANSITION}
          >
            <m.button
              type="button"
              onClick={onConfirm}
              {...tapMotion(reduceMotion)}
            >
              外す
            </m.button>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// 読めた画像。押すと広げる。
// 「再読み込み」を押して読めたとき(`takesFocus`)は、ボタンが消えて行き場を失ったフォーカスを受ける。
function ReadyImage({
  name,
  url,
  takesFocus,
  onBroken,
  onRemove,
}: {
  name: string;
  url: string;
  takesFocus: boolean;
  onBroken: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // 閉じる動きの間は、中身が前の描画のまま残るので、広げているかは ref でも持つ。
  const openRef = useRef(false);
  const changeOpen = (next: boolean) => {
    openRef.current = next;
    setOpen(next);
  };
  const buttonRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  // 外すと決めた後に、まだ閉じ終えていないダイアログの数。
  const closingRef = useRef(0);
  useLayoutEffect(() => {
    if (takesFocus && isFocusLost(document.activeElement)) {
      buttonRef.current?.focus();
    }
  }, [takesFocus]);
  // 確認は、広げた画像の上に出す。やめたら「この画像を外す」へ、広げた画像も閉じたら、小さい画像へ戻す。
  // 外すと2つが同時に閉じる。先に閉じ終えたほうが、まだ閉じる途中のほうからフォーカスを奪わないよう、失われたときだけ移す。
  const returnFocus = () => {
    if (!isFocusLost(document.activeElement)) return;
    (removeRef.current ?? buttonRef.current)?.focus();
  };
  // 外すのは、確認と広げた画像の、両方が閉じ終えてからにする。先に外すと、読み直しが、閉じる動きの途中のダイアログごと画像を消す。
  const handleClosed = () => {
    returnFocus();
    if (closingRef.current === 0) return;
    closingRef.current -= 1;
    if (closingRef.current === 0) onRemove();
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`${name}を大きく見る`}
        aria-haspopup="dialog"
        onClick={() => changeOpen(true)}
        className={`${FRAME} outline-none transition-[opacity] hover:opacity-90 focus-visible:ring-[3px] focus-visible:ring-ring/50`}
      >
        <img
          src={url}
          alt=""
          onError={onBroken}
          className="size-full object-cover"
        />
      </button>
      <LargeImageDialog
        name={name}
        url={url}
        open={open}
        onOpenChange={changeOpen}
        removeRef={removeRef}
        onRemove={() => {
          // 閉じる動きの間も、ボタンは押せる。確認だけが残ると、`closingRef` の数が合わず、外すのが次に閉じたときにずれる。
          if (openRef.current) setConfirming(true);
        }}
        onClosed={handleClosed}
      />
      <RemoveImageDialog
        name={name}
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          // 閉じる動きの間に、もう一度押された。
          if (closingRef.current > 0) return;
          closingRef.current = 2;
          setConfirming(false);
          changeOpen(false);
        }}
        onClosed={handleClosed}
      />
    </>
  );
}

function ImageEntry({
  itemId,
  imageId,
  name,
  onRemove,
}: {
  itemId: string;
  imageId: string;
  name: string;
  onRemove: () => void;
}) {
  const { image, reload, reloaded, fail } = useWorkItemImage(itemId, imageId);
  const reduceMotion = usePrefersReducedMotion();
  // 読めなかった枠から開いた確認。読み直しが済んで枠が消えても、答えを失わないよう、枠の外に持つ。
  const [confirming, setConfirming] = useState(false);
  const confirmedRef = useRef(false);
  const entryRef = useRef<HTMLLIElement>(null);
  const failedTextId = useId();
  const removeRef = useRef<HTMLButtonElement>(null);
  // 外すのは、確認が閉じ終えてからにする(`ReadyImage` と同じ理由)。
  const handleClosed = () => {
    (removeRef.current ?? entryRef.current?.querySelector("button"))?.focus();
    if (!confirmedRef.current) return;
    confirmedRef.current = false;
    onRemove();
  };
  // 読めなかった枠は、文とボタンを収めるために、画像の並びの下に、幅いっぱいで置く。
  return (
    <li
      ref={entryRef}
      className={image.kind === "failed" ? "order-last basis-full" : ""}
    >
      {image.kind === "loading" && <LoadingImage />}
      {image.kind === "failed" && (
        <LoadFailed
          text={imageLoadFailedText(name)}
          textId={failedTextId}
          reloading={image.reloading}
          onReload={reload}
        >
          <Button
            asChild
            variant="outline"
            size="sm"
            className={MOTION_BUTTON_TRANSITION}
          >
            <m.button
              ref={removeRef}
              type="button"
              aria-haspopup="dialog"
              aria-describedby={failedTextId}
              onClick={() => setConfirming(true)}
              {...tapMotion(reduceMotion)}
            >
              この画像を外す
            </m.button>
          </Button>
        </LoadFailed>
      )}
      {image.kind === "ready" && (
        <ReadyImage
          name={name}
          url={image.url}
          takesFocus={reloaded}
          onBroken={fail}
          onRemove={onRemove}
        />
      )}
      <RemoveImageDialog
        name={name}
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          confirmedRef.current = true;
          setConfirming(false);
        }}
        onClosed={handleClosed}
      />
    </li>
  );
}

/**
 * 説明のタブの「画像」のまとまり。説明の下に置く。
 *
 * 付けた画像を小さく並べ、押すと広げる。広げた画面から、確かめてから外せる。
 * 読めなかった画像は、代わりに出す枠から、読み直すか、確かめてから外せる。
 * Issue から取り込めなかった画像があれば、枚数と理由を1行で添える。
 * 画像も記録もなければ、何も描かない。
 *
 * @param props `images` は、付けた画像。並び順。`failures` は、取り込めなかった画像の、理由ごとの枚数。
 */
export function WorkItemImages({
  itemId,
  images,
  failures,
}: {
  itemId: string;
  images: WorkItemDetail["images"];
  failures: WorkItemDetail["imageFailures"];
}) {
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const remove = useRemoveWorkItemImage(itemId, listRef);
  const failuresText = imageFailuresText(failures);
  if (images.length === 0 && failuresText === undefined) return null;
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2 id={headingId} className="text-sm font-medium">
        画像
      </h2>
      {images.length > 0 && (
        <ul ref={listRef} className="mt-3 flex flex-wrap gap-3">
          {images.map(({ id }, index) => (
            <ImageEntry
              key={id}
              itemId={itemId}
              imageId={id}
              name={imageName(index)}
              onRemove={() => void remove(id, index)}
            />
          ))}
        </ul>
      )}
      {failuresText !== undefined && (
        <p className="mt-3 text-[13px] text-pretty text-muted-foreground">
          <Phrases text={failuresText} />
        </p>
      )}
    </section>
  );
}
