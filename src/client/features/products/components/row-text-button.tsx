import type { ComponentProps } from "react";

/**
 * 行の下の表示に置く、文の形のボタン。候補の一覧の「読み直す」と同じ見た目にする。
 *
 * 帯(`RowNotice`)の弱い操作と、1行の小さな文(`RowStatusLine`)の操作に使う。
 * 待ちの表示(`PendingLabel`)を重ねられるよう、位置の基準(`relative`)になる。
 * `data-*` などの属性は、そのまま `button` に渡す。
 */
export function RowTextButton(
  props: Omit<ComponentProps<"button">, "type" | "className">,
) {
  return (
    <button
      {...props}
      type="button"
      className="relative rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    />
  );
}
