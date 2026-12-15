import { type Ref, useState } from "react";

import { ProductMark } from "@/client/components/product-mark";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { UNDECIDED_TEXT } from "@/shared/work-item-labels";

// Radix の Select は、空文字を値にできない。未定をこの値で表す。プロダクトの ID は UUID なので、重ならない。
const UNASSIGNED = "unassigned";

/**
 * 作業項目のプロダクトを、生きているプロダクトと「未定」から1つ選ぶ。
 *
 * 数と名前の長さに上限がないので、種別のようなボタンの並びにせず、選択欄にする。
 * 「未定」は先頭に置き、区切りでプロダクトと分ける。「未定」という名前のプロダクトがあっても見分けられるようにするため。
 * 長い名前は、選択欄の幅で切る。
 */
export function ProductSelect({
  ref,
  id,
  products,
  value,
  onChange,
  errorId,
  locked = false,
  noteId,
}: {
  ref: Ref<HTMLButtonElement>;
  id: string;
  products: readonly ProductOption[];
  value: string | null;
  onChange: (productId: string | null) => void;
  errorId: string | undefined;
  /** 今の状態では変えられないか。押せない見た目にし、開かず、値も変えない。フォーカスは受けたままにする。 */
  locked?: boolean;
  /** 変えられない理由の添え書きの ID。 */
  noteId?: string | undefined;
}) {
  // 変えられない間は開かないよう、開閉をここで持つ。
  const [open, setOpen] = useState(false);
  // 開いている間に変えられなくなったら、閉じたことにする。変えられるように戻ったときに、ひとりでに開き直さないため。
  if (locked && open) setOpen(false);
  const describedBy =
    [errorId, noteId].filter((part) => part !== undefined).join(" ") ||
    undefined;
  return (
    <Select
      open={open}
      onOpenChange={(next) => setOpen(next && !locked)}
      value={value ?? UNASSIGNED}
      // 閉じたままの引き金でも、文字を打つと値が変わる(Radix の先頭の文字での選択)。変えられない間は受けない。
      onValueChange={(next) => {
        if (!locked) onChange(next === UNASSIGNED ? null : next);
      }}
    >
      <SelectTrigger
        ref={ref}
        id={id}
        aria-describedby={describedBy}
        aria-invalid={errorId !== undefined || undefined}
        // 無効にしてもフォーカスは受けたままにする。開いている間に着手されても、フォーカスが行き場を失わないため。
        aria-disabled={locked || undefined}
        // 長い名前を選んだときに、引き金が名前の幅まで広がって、ダイアログの本文ごと横にはみ出さないようにする。
        // 2つの欄に分けた広い幅では、右の欄の幅いっぱいに広げ、原因の項目の欄の幅と揃える。1列のときは、上限のままにする。
        className="w-full min-w-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:max-w-72 lg:group-data-[two-pane]/fields:max-w-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-(--radix-select-trigger-width)">
        <SelectItem value={UNASSIGNED}>
          <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
        </SelectItem>
        {products.length > 0 && <SelectSeparator />}
        {products.map((product) => (
          <SelectItem
            key={product.id}
            value={product.id}
            // 名前を切れるよう、Radix が名前を包む要素を縮めてよいことにする。
            className="*:[span]:last:min-w-0"
          >
            <ProductMark name={product.name} place="select" />
            <span className="truncate">{product.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
