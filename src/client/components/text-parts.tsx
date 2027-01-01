import { Fragment } from "react";

import { PathText } from "@/client/components/path-text";
import { WrappedText } from "@/client/components/wrapped-text";
import type { TextPart } from "@/client/lib/text-parts";

// 全角の開きかっこ。
const OPENING_BRACKET = /^[（「『［【〔]/u;

/**
 * 文の片を並べる。名前の片は、コードの字体で出す。
 *
 * ただの文の片は、ふつうに折り返す(`WrappedText`)。
 * 名前の片は途中で折らない。パスは `/` の後でだけ折る(`PathText`)。名前の片に接するかっこは、字の空きを詰める(`halt`)。
 * `nowrap` の片(操作の名前)も、途中で折らない。
 * 名前の片の後に続く開きかっこの前では、改行してよい。
 */
export function TextParts({ parts }: { parts: readonly TextPart[] }) {
  // 片の並びは描くたびに同じなので、位置を鍵にする。
  return parts.map((part, index) => {
    if (part.code) {
      return (
        <code
          key={index}
          className="rounded-sm bg-foreground/5 px-1 font-mono text-[12px] wrap-anywhere"
        >
          <PathText text={part.text} />
        </code>
      );
    }
    if (part.nowrap === true) {
      // もう包んであるので、`WrappedText` を通さない。
      return (
        <span key={index} className="whitespace-nowrap">
          {part.text}
        </span>
      );
    }
    const previous = parts[index - 1];
    return (
      <Fragment key={index}>
        {/* 英数字と開きかっこの間(`API_KEY（`)には、改行の切れ目がない。WebKit では、狭い幅で、かっこの後から折れた。 */}
        {/* 前に切れ目を置き、かっこごと次の行へ送る。 */}
        {previous?.code === true && OPENING_BRACKET.test(part.text) && <wbr />}
        <span
          className={part.tight ? "[font-feature-settings:'halt']" : undefined}
        >
          <WrappedText text={part.text} />
        </span>
      </Fragment>
    );
  });
}
