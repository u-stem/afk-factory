import { m } from "motion/react";

import { SELECTION_SLIDE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 選ばれた項目の地。選んだ項目へ滑って移る。
 *
 * 親の項目には `relative isolate` を付ける。地は項目いっぱいに広がり、文字の背面に置かれる。
 * 地は文字の兄弟にする。文字を子にすると、項目の幅が違うために地と一緒に伸び縮みする。
 * 同じ `layoutId` を持つ地は、同じ `LayoutGroup` の中で1つだけ描く。
 * 親の項目が枠線を持つときは、`className` の `-inset-px` で枠線の外まで広げ、項目と同じ大きさにする。
 */
export function SelectionPill({
  layoutId,
  className,
}: {
  layoutId: string;
  className?: string;
}) {
  return (
    <m.span
      layoutId={layoutId}
      aria-hidden="true"
      transition={SELECTION_SLIDE}
      // 角の丸みと影は style に書く。className の値は、地の伸び縮みで歪む。
      // 丸みの 8 は項目と同じ rounded-md(--radius-md)。影は Tailwind の shadow-sm と同じ値。
      style={{
        borderRadius: 8,
        boxShadow:
          "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
      }}
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 bg-background dark:bg-input/60",
        className,
      )}
    />
  );
}
