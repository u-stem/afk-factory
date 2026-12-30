import { ChevronRightIcon } from "lucide-react";

/** 一覧の行の、次にすることの形。中身の幅にする。置く側が行の右端へ寄せて(`justify-end`)、区切りの中で矢印の位置をそろえる。 */
export const NEXT_ACTION_SHAPE =
  "flex shrink-0 items-center rounded-lg py-1 pr-2 pl-2.5 text-row-note font-medium whitespace-nowrap text-primary-text";

/**
 * 次にすることの、文字のすぐ後ろに付ける矢印の形。
 *
 * 間は、箱の `gap` や `justify-between` でなく、矢印の余白で取る。ブラウザの拡張機能がリンクの末尾に要素を足しても、矢印が動かないようにするため。
 */
export const NEXT_ACTION_ARROW = "ml-1 size-3.5 shrink-0";

/**
 * 一覧の行を押した先でするもの。タスクと点検の一覧が使う。
 *
 * 行のリンクの中の文字で、押す先を増やさない。
 *
 * @param props.id 行のリンクの説明に結ぶときの `id`。
 */
export function NextActionLabel({
  id,
  label,
}: {
  id?: string | undefined;
  label: string;
}) {
  return (
    <span id={id} className={NEXT_ACTION_SHAPE}>
      {label}
      <ChevronRightIcon aria-hidden="true" className={NEXT_ACTION_ARROW} />
    </span>
  );
}
