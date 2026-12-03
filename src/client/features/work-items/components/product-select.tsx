import type { Ref } from "react";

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
}: {
  ref: Ref<HTMLButtonElement>;
  id: string;
  products: readonly ProductOption[];
  value: string | null;
  onChange: (productId: string | null) => void;
  errorId: string | undefined;
}) {
  return (
    <Select
      value={value ?? UNASSIGNED}
      onValueChange={(next) => onChange(next === UNASSIGNED ? null : next)}
    >
      <SelectTrigger
        ref={ref}
        id={id}
        aria-describedby={errorId}
        aria-invalid={errorId !== undefined || undefined}
        // 長い名前を選んだときに、引き金が名前の幅まで広がって、ダイアログの本文ごと横にはみ出さないようにする。
        className="w-full min-w-0 sm:max-w-72"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-(--radix-select-trigger-width)">
        <SelectItem value={UNASSIGNED}>
          <span className="text-muted-foreground">未定</span>
        </SelectItem>
        {products.length > 0 && <SelectSeparator />}
        {products.map((product) => (
          <SelectItem
            key={product.id}
            value={product.id}
            // 名前を切れるよう、Radix が名前を包む要素を縮めてよいことにする。
            className="*:[span]:last:min-w-0"
          >
            <ProductMark name={product.name} size="sm" />
            <span className="truncate">{product.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
