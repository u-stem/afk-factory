import { m } from "motion/react";

import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

/**
 * サイドバーの上端の行で、アプリの名前の下に出す、動いているサーバーの版の1行。
 *
 * 操作ではないので、リンクにもボタンにもしない。ツールチップも付けず、字は選べるままにする。
 * 読み上げには、見えない「版: 」を頭に足す。
 * 行の中のロゴとアプリの名前の位置を基準に、名前の真下へ重ねる(名前の高さと余白は `Brand` が決める)。
 * 畳むと、アプリの名前と同じ動き(`SidebarLabel`)で消え、押せず、読み上げにも残らない(`inert`)。
 *
 * @param text 出す文字(`serverVersionText`)。null なら何も描かない。
 * @param hidden サイドバーを畳んでいるか。
 */
export function SidebarVersion({
  text,
  hidden,
}: {
  text: string | null;
  hidden: boolean;
}) {
  if (text === null) return null;

  return (
    // 左は、ロゴ(32px)と間(8px)の分。右は、「サイドバーを閉じる」を避ける分(ホームへのリンクの pr-10)。
    // 畳んで行が狭まると、左右の指定が重なって幅が 0 になり、はみ出さない。
    <m.div
      className="absolute top-[calc(50%+2px)] right-10 left-10 flex h-4 items-center"
      // 後から現れたときは、アプリの名前が寄る動きに合わせて、薄い状態から現れる。
      initial={{ opacity: 0, x: -6 }}
      animate={hidden ? { opacity: 0, x: -6 } : { opacity: 1, x: 0 }}
      transition={SIDEBAR_LABEL_TRANSITION}
      inert={hidden}
    >
      <p className="truncate text-xs text-muted-foreground tabular-nums">
        <span className="sr-only">版: </span>
        {text}
      </p>
    </m.div>
  );
}
