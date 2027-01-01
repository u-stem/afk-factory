import { Fragment } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { needsBreakMark, splitPhrases } from "@/client/lib/phrases";

/**
 * 真ん中にそろえた短い文を、文節の切れ目でだけ改行して出す。空の表示、知らせの帯、下から出る面の見出しなどに使う。
 *
 * 真ん中にそろえた文は、左右の空きが目立たず、言葉の途中で折れるほうが目につくため。ほかの文は、`WrappedText` で出す。
 * 切れ目に `<wbr>` を入れ、`keep-all` でそれ以外の場所の改行を止める。
 */
export function Phrases({ text }: { text: string }) {
  return (
    <span className="[word-break:keep-all]">
      {splitPhrases(text).map((phrase, index) => (
        // 同じ文からは、いつも同じ並びになるので、位置を key にしてよい。
        <Fragment key={`${index}-${phrase}`}>
          {index > 0 && needsBreakMark(phrase) && <wbr />}
          <WrappedText text={phrase} />
        </Fragment>
      ))}
    </span>
  );
}
