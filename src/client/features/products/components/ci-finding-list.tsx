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

/**
 * 見つかったものを、1行ずつ並べる。
 *
 * どちらの形でも、項目の頭に黒丸を付ける。折り返した行が、次の項目に見えないため。
 * `layout` が `indented` なら、黒丸の分だけ字下げする(受け入れのダイアログ)。
 * `hanging` なら、字下げせず、黒丸を文の左端の外へ出す(行の下の表示)。
 * 文の左端を、見出しの文と揃えたまま、黒丸がアイコンの列と文の列の間に入るため(docs/ui/products.md の「行の下の表示」)。
 * `hanging` の黒丸は、ブラウザの黒丸(`list-outside`)を使わずに描く。
 * 黒丸と文の間の空きがブラウザごとに違い、Chrome ではアイコンの列に入ったため。
 */
export function CiFindingList({
  findings,
  layout,
}: {
  findings: readonly CiFinding[];
  layout: "indented" | "hanging";
}) {
  return (
    <ul
      className={
        layout === "indented" ? "list-disc space-y-0.5 pl-5" : "space-y-1.5"
      }
    >
      {findings.map((finding) => {
        const parts = ciFindingParts(finding);
        // 同じ見つかったものは並ばないので、文を鍵にする。
        return (
          <li
            key={parts.map((part) => part.text).join("\u0000")}
            // 帯と1行の文は、どちらもアイコンの列が 16〜32px、文の列が 44px から始まり、1行の高さが 20px である。
            // 4px の黒丸を、その間の 35〜39px と、1行目の高さの中央に置く。アイコンの絵は枠の内側に余白を持つので、少しアイコン寄りにすると、両側の空きが揃って見える。
            className={
              layout === "hanging"
                ? "relative before:absolute before:top-2 before:-left-[9px] before:size-1 before:rounded-full before:bg-muted-foreground"
                : undefined
            }
          >
            <CiText parts={parts} />
          </li>
        );
      })}
    </ul>
  );
}
