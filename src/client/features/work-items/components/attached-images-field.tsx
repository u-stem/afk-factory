import { ImagePlusIcon, XIcon } from "lucide-react";
import { type RefObject, useEffect, useId, useRef } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type {
  AttachedImage,
  AttachedImages,
} from "@/client/features/work-items/hooks/use-attached-images";
import {
  IMAGE_ACCEPT,
  IMAGE_FIELD_NOTE,
  imageRefusalText,
  lostImagesText,
} from "@/client/features/work-items/lib/image-file";
import { imageName } from "@/client/features/work-items/lib/work-item-images";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { cn } from "@/client/lib/utils";

// 画像の並びか断りの行が開き終えるまでの長さ(ミリ秒)。開く途中の高さで、運ぶ先を決めないため。
const REVEAL_SETTLE_MS = 250;

// 付けた画像の並び。外すと、次の画像の「外す」へ、なければ付けるボタンへ、フォーカスを移す。
function Thumbnails({
  images,
  onRemove,
  buttonRef,
}: {
  images: readonly AttachedImage[];
  onRemove: (id: string) => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const requestFocus = useFocusAfterRender((id: string) =>
    (removeButtons.current.get(id) ?? buttonRef.current)?.focus(),
  );
  return (
    <BelowFieldReveal show={images.length > 0}>
      {/* 「外す」のボタンは画像の角からはみ出すので、切れないよう、上と右に余白を取る。 */}
      <ul className="flex flex-wrap gap-3 pt-3 pr-2">
        {images.map(({ id, url }, index) => (
          <li
            key={id}
            className="relative size-20 rounded-lg border border-border bg-muted/40"
          >
            <img
              src={url}
              // つかんで落とした画像を、新しいファイルとして受けないため。
              draggable={false}
              alt={imageName(index)}
              className="size-full rounded-[7px] object-cover text-xs"
            />
            <Button
              ref={(button) => {
                if (button === null) removeButtons.current.delete(id);
                else removeButtons.current.set(id, button);
              }}
              type="button"
              variant="outline"
              size="icon"
              aria-label={`${imageName(index)}を外す`}
              className="absolute -top-2 -right-2 size-6 rounded-full bg-background dark:bg-background"
              onClick={() => {
                requestFocus(images[index + 1]?.id ?? "");
                onRemove(id);
              }}
            >
              <XIcon className="size-3" />
            </Button>
          </li>
        ))}
      </ul>
    </BelowFieldReveal>
  );
}

/**
 * 画像のファイルを選ぶ、見えない欄。付けるボタンが、`inputRef` を通して押す。
 *
 * @param attached 付けている画像と、付ける関数。
 */
export function ImageFileInput({
  inputRef,
  attached,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  attached: AttachedImages;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      multiple
      hidden
      accept={IMAGE_ACCEPT}
      onChange={(event) => {
        const { files } = event.currentTarget;
        attached.attach([...(files ?? [])]);
        // 外した後に、同じファイルを選び直せるようにする。
        event.currentTarget.value = "";
      }}
    />
  );
}

/**
 * 付けた画像の並びと、付けられなかった画像の知らせ。何もない間は、場所を取らない。
 *
 * 付けた画像は小さく並べ、1枚ずつ外せる。
 * 付けられなかった画像は、1枚1行で、名前と理由を出す。ほかの画像は付けたままにする。
 *
 * @param attached 付けている画像と、外す関数。
 */
export function AttachedImagesList({ attached }: { attached: AttachedImages }) {
  const thumbnailsRef = useRef<HTMLDivElement>(null);
  const refusalsRef = useRef<HTMLDivElement>(null);
  const reduceMotion = usePrefersReducedMotion();
  const { images, refusals, refusalRound, lostCount, buttonRef } = attached;

  // 付けたら画像の並びを、断ったらその行を、見える所まで運ぶ。狭い画面では、フッターの下に隠れるため。
  // 付けるたびに `refusalRound` が進む。外したときと、画像を残して開き直したときは、枚数が増えないので運ばない。
  const refused = refusals.length > 0;
  const count = images.length;
  const shownCount = useRef(count);
  useEffect(() => {
    const added = count > shownCount.current;
    shownCount.current = count;
    if (!refused && !added) return;
    const target = refused ? refusalsRef : thumbnailsRef;
    const timer = setTimeout(
      () =>
        target.current?.scrollIntoView({
          block: "nearest",
          behavior: reduceMotion ? "instant" : "smooth",
        }),
      REVEAL_SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [count, refused, refusalRound, reduceMotion]);

  return (
    <>
      <div ref={thumbnailsRef} className="scroll-mb-4">
        <Thumbnails
          images={images}
          onRemove={attached.remove}
          buttonRef={buttonRef}
        />
      </div>
      {/* 貼り付けても、フォーカスは動かない。付いたことを、読み上げに伝える。 */}
      <p role="status" className="sr-only">
        {images.length > 0 && `画像を${images.length}枚付けています`}
      </p>
      <BelowFieldReveal show={lostCount > 0}>
        <p className="pt-3 text-[13px] text-pretty text-destructive">
          <Phrases text={lostImagesText(lostCount)} />
        </p>
      </BelowFieldReveal>
      {/* 読み上げに伝える領域は、断る前から置いておく。 */}
      <div ref={refusalsRef} role="alert" className="scroll-mb-4">
        <BelowFieldReveal show={refused}>
          <ul
            key={refusalRound}
            className="grid gap-1 pt-3 text-[13px] text-pretty wrap-anywhere text-destructive"
          >
            {refusals.map((refusal, index) => (
              // 同じ名前のファイルが並ぶことがある。並びは、断るたびに作り直す。
              // oxlint-disable-next-line react/no-array-index-key -- 並びは途中で変わらない
              <li key={index}>
                <Phrases text={imageRefusalText(refusal)} />
              </li>
            ))}
          </ul>
        </BelowFieldReveal>
      </div>
    </>
  );
}

/**
 * 追加のダイアログの、画像を付ける欄。説明の下に置く。
 *
 * ボタンからファイルを選べる。貼り付けと、落とすことは、ダイアログの全体で受ける(`useFileIntake`)。
 *
 * @param attached 付けている画像と、付ける、外す関数。
 * @param dragging ファイルを、画面の上に運んでいる途中か。落とせることを、枠で示す。
 */
export function AttachedImagesField({
  attached,
  dragging,
}: {
  attached: AttachedImages;
  dragging: boolean;
}) {
  const noteId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="pt-4">
      <div
        className={cn(
          "rounded-md outline-2 outline-offset-4 outline-transparent transition-[outline-color] outline-dashed",
          dragging && "outline-ring",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button
            ref={attached.buttonRef}
            type="button"
            variant="outline"
            size="sm"
            aria-describedby={noteId}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlusIcon />
            画像を付ける
          </Button>
          <p
            id={noteId}
            className="min-w-60 flex-1 text-[13px] text-pretty text-muted-foreground"
          >
            <Phrases text={IMAGE_FIELD_NOTE} />
          </p>
          <ImageFileInput inputRef={inputRef} attached={attached} />
        </div>
        <AttachedImagesList attached={attached} />
      </div>
    </div>
  );
}
