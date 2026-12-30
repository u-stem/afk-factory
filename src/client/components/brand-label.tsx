import { AnimatePresence, m } from "motion/react";

import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { APP_NAME } from "@/shared/app-name";

/**
 * サイドバーの上端の行で、アプリの名前と、その下に添える動いているサーバーの版を並べた中身。
 * ホームへのリンクの `SidebarLabel` の中に置く。
 *
 * 名前と版は縦に積むので、2行を合わせた高さが、ロゴの縦の中央に置かれる。位置は、レイアウトが決める。
 * 版がないとき(読めていないときも)は、名前だけを、これまでと同じ形で描く。
 * 版があるときだけ、名前を1行の箱にして、あふれたら「…」で切る。2行とも同じ。
 * 版は操作ではないので、リンクもボタンもツールチップも足さない。字は選べるままにする。
 * 読み上げには、見えない「版: 」を頭に足す。リンクの名前は、アプリの名前に、この版が続く形になる。
 *
 * 最初の描画から版があるときは、動かさない(`initial={false}`)。
 * 最初の描画の後に版が分かったときは、版の行が高さと不透明度で現れ、名前は積みの中央へ滑って寄る。
 * 動きを減らす設定では、高さはすぐ変わる(`MotionConfig`)。
 * 畳んだときは、`SidebarLabel` が、名前と一緒に消す。
 *
 * @param serverVersion 版の文字(`serverVersionText`)。出すものがなければ null。
 */
export function BrandLabel({
  serverVersion,
}: {
  serverVersion: string | null;
}) {
  return (
    <>
      <span
        className={cn(
          "font-semibold tracking-tight",
          serverVersion !== null && "block truncate",
        )}
      >
        {APP_NAME}
      </span>
      <AnimatePresence initial={false}>
        {serverVersion !== null && (
          <m.span
            className="block truncate text-xs text-muted-foreground tabular-nums"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            transition={ROW_PRESENCE}
          >
            <span className="sr-only">バージョン: </span>
            {serverVersion}
          </m.span>
        )}
      </AnimatePresence>
    </>
  );
}
