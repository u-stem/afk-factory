import { Fragment } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import type { CiFinding } from "@/client/features/products/api/products-api";
import {
  ciFindingParts,
  type TextPart,
} from "@/client/features/products/lib/ci-exposure-text";

// 全角の開きかっこ。
const OPENING_BRACKET = /^[（「『［【〔]/u;

/**
 * 文の片を並べる。名前の片は、コードの字体で出す。
 *
 * ただの文の片は、文節の切れ目でだけ改行する(`Phrases`)。隣の名前の片の文字を渡し、`` `GITHUB_TOKEN` を`` の「を」を行の頭に置かない。
 * 名前の片は途中で折らない。パスは `/` の後でだけ折る(`PathText`)。名前の片に接するかっこは、字の空きを詰める(`halt`)。
 * 名前の片の後に続く開きかっこの前では、改行してよい。
 */
export function CiText({ parts }: { parts: readonly TextPart[] }) {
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
    // 名前の片は中を包まずに出すので、端が記号の並びでも、隣の文字として扱う(`PhraseEdges`)。
    const previous = parts[index - 1];
    const next = parts[index + 1];
    return (
      <Fragment key={index}>
        {/* 英数字と開きかっこの間(`API_KEY（`)には、改行の切れ目がない。ui-check の WebKit では、狭い幅で、かっこの後から折れた(Chrome では起きなかった)。 */}
        {/* 前に切れ目を置き、かっこごと次の行へ送る。 */}
        {previous?.code === true && OPENING_BRACKET.test(part.text) && <wbr />}
        <span
          className={part.tight ? "[font-feature-settings:'halt']" : undefined}
        >
          <Phrases
            text={part.text}
            edges={{
              before: previous?.text ?? "",
              beforeKeptAsIs: previous?.code === true,
              after: next?.text ?? "",
              afterKeptAsIs: next?.code === true,
            }}
          />
        </span>
      </Fragment>
    );
  });
}

/**
 * 見つかったものを、1行ずつ並べる。
 *
 * `bullets` が真なら、黒丸を付けて字下げする(受け入れのダイアログ)。
 * 行の下の表示では付けない。左端を見出しの文に揃え、項目の頭は、コードの字体の囲みが目印になるため(docs/ui/products.md の「行の下の表示」)。
 */
export function CiFindingList({
  findings,
  bullets,
}: {
  findings: readonly CiFinding[];
  bullets: boolean;
}) {
  return (
    <ul className={bullets ? "list-disc space-y-0.5 pl-5" : "space-y-1"}>
      {findings.map((finding) => {
        const parts = ciFindingParts(finding);
        // 同じ見つかったものは並ばないので、文を鍵にする。
        return (
          <li key={parts.map((part) => part.text).join("\u0000")}>
            <CiText parts={parts} />
          </li>
        );
      })}
    </ul>
  );
}
