import { Fragment } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import type { CiFinding } from "@/client/features/products/api/products-api";
import {
  ciFindingItems,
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

// 文の片を、鍵にする文字にする。
function partsKey(parts: readonly TextPart[]): string {
  return parts.map((part) => part.text).join("\u0000");
}

// 黒丸。1つ上の段の文の左端に、4px の丸を、1行目(20px)の高さの中央に置く。文は丸の 5px 後ろから始める。
const BULLET =
  "relative before:absolute before:top-2 before:-left-[9px] before:size-1 before:rounded-full before:bg-muted-foreground";

/**
 * 見つかったものを、1行ずつ並べる。同じ範囲のものが2件以上あれば、1つの見出しの下に入れ子で並べる(`ciFindingItems`)。
 *
 * 項目の頭に黒丸を付ける。折り返した行が、次の項目に見えないため。
 * 黒丸の左端は、1つ上の段の文の左端に揃える(docs/ui/products.md の「行の下の表示」)。入れ子の子も同じ形にする。
 * 黒丸は、ブラウザの黒丸(`list-disc`)を使わずに描く。黒丸と文の間の空きが、ブラウザごとに違うため。
 */
export function CiFindingList({
  findings,
}: {
  findings: readonly CiFinding[];
}) {
  return (
    <ul className="space-y-1.5 pl-[9px]">
      {/* 同じ見つかったものは並ばず、見出しは範囲ごとに1つなので、文を鍵にする。 */}
      {ciFindingItems(findings).map((item) => (
        <li key={partsKey(item.parts)} className={BULLET}>
          <CiText parts={item.parts} />
          {item.children.length > 0 && (
            // 子の間は、上の段の項目の間より詰め、見出しとのまとまりを見せる。
            <ul className="mt-1 space-y-1 pl-[9px]">
              {item.children.map((child) => (
                <li key={partsKey(child)} className={BULLET}>
                  <CiText parts={child} />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
