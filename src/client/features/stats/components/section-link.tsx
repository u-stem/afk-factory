import { Link, type LinkOptions } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

/**
 * 箱の見出しの右に置く、詳しい画面へ移るリンク。
 *
 * @param props.link 行き先(`linkOptions` で作る)。
 * @param props.text 見える文字。
 * @param props.name 読み上げの名前。見える文字だけで行き先が分かるなら省く。
 * @param props.arrivalFocus 先の画面のパス。そこから戻ったとき、このリンクがフォーカスを受ける(`data-arrival-focus`、use-focus-on-navigation.ts)。
 */
export function SectionLink({
  link,
  text,
  name,
  arrivalFocus,
}: {
  link: LinkOptions;
  text: string;
  name?: string;
  arrivalFocus?: string;
}) {
  return (
    <Link
      {...link}
      aria-label={name}
      data-arrival-focus={arrivalFocus}
      // 押せる範囲を、文字の外まで広げる。スマホの指でも押せるようにするため。
      // 矢印の絵の右の余白だけ右へずらし、箱の右端にそろえる。
      className="relative -mr-1 inline-flex items-center gap-0.5 rounded-sm font-medium underline-offset-2 outline-none after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {text}
      <ChevronRightIcon aria-hidden="true" className="size-3.5" />
    </Link>
  );
}
