import { StateSwap } from "@/client/components/state-swap";
import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 一覧の行の下に出す、1行の小さな文。判断が要らない行の状態を出す。行の中身のすぐ下、帯より上に置く。
 *
 * 文は 13px の控えめな色にし、行の名前の左端に揃える。
 * 文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(`StateSwap`)。最初に描いたときの文は動かさない。
 */
export function RowStatusLine({ text }: { text: string }) {
  return (
    // 下の余白は、行の下の余白(8px)と揃える。後に帯が続いても、帯の区切り線に接しないため。
    // 行の高さは、帯と揃える。中の文は `WrappedText` を通すので、包む側で `text-pretty` を付ける。
    <div className="pr-4 pb-2 pl-11 text-note leading-5 text-pretty text-muted-foreground">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <StateSwap as="span" swapKey={text}>
          <WrappedText text={text} />
        </StateSwap>
      </p>
    </div>
  );
}
