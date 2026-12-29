import { ChevronRightIcon } from "lucide-react";

/** 一覧の行の、次にすることの形。どの行でも同じ大きさにし、区切りの中で文字の左端と矢印の位置をそろえる。 */
export const NEXT_ACTION_SHAPE =
  "flex w-full items-center justify-between gap-2 rounded-lg py-1 pr-2 pl-2.5 text-row-note font-medium whitespace-nowrap text-primary-text";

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
      <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
    </span>
  );
}
