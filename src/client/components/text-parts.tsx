import { Fragment } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import type { TextPart } from "@/client/lib/text-parts";

// 全角の開きかっこ。
const OPENING_BRACKET = /^[（「『［【〔]/u;

/**
 * 文の片を並べる。名前の片は、コードの字体で出す。
 *
 * ただの文の片は、文節の切れ目でだけ改行する(`Phrases`)。隣の名前の片の文字を渡し、`` `GITHUB_TOKEN` を`` の「を」を行の頭に置かない。
 * 名前の片は途中で折らない。パスは `/` の後でだけ折る(`PathText`)。名前の片に接するかっこは、字の空きを詰める(`halt`)。
 * `nowrap` の片(操作の名前)も、途中で折らない。
 * 名前の片の後に続く開きかっこの前では、改行してよい。
 * `breakBefore` の名前の片の前でも、改行してよい(`<wbr>`)。
 */
export function TextParts({ parts }: { parts: readonly TextPart[] }) {
  // 片の並びは描くたびに同じなので、位置を鍵にする。
  return parts.map((part, index) => {
    if (part.code) {
      return (
        <Fragment key={index}>
          {part.breakBefore === true && <wbr />}
          <code className="rounded-sm bg-foreground/5 px-1 font-mono text-[12px] wrap-anywhere">
            <PathText text={part.text} />
          </code>
        </Fragment>
      );
    }
    if (part.nowrap === true) {
      // 中に改行の切れ目(`<wbr>`)を置かないよう、`Phrases` を通さない。WebKit は、`nowrap` の中の `<wbr>` でも折り返したため。
      return (
        <span key={index} className="whitespace-nowrap">
          {part.text}
        </span>
      );
    }
    // 名前の片と、途中で改行しない片は、中を包まずに出すので、端が記号の並びでも、隣の文字として扱う(`PhraseEdges`)。
    const previous = parts[index - 1];
    const next = parts[index + 1];
    return (
      <Fragment key={index}>
        {/* 英数字と開きかっこの間(`API_KEY（`)には、改行の切れ目がない。ui-check の WebKit では、狭い幅で、かっこの後から折れた。 */}
        {/* 前に切れ目を置き、かっこごと次の行へ送る。 */}
        {previous?.code === true && OPENING_BRACKET.test(part.text) && <wbr />}
        <span
          className={part.tight ? "[font-feature-settings:'halt']" : undefined}
        >
          <Phrases
            text={part.text}
            edges={{
              before: previous?.text ?? "",
              beforeKeptAsIs:
                previous?.code === true || previous?.nowrap === true,
              after: next?.text ?? "",
              afterKeptAsIs: next?.code === true || next?.nowrap === true,
            }}
          />
        </span>
      </Fragment>
    );
  });
}
