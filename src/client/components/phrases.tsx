import { Fragment } from "react";

import {
  breakAfterPathSlashes,
  keepTogetherClassName,
  needsBreakMark,
  type PhraseEdges,
  splitKeptTogether,
  splitPhrases,
} from "@/client/lib/phrases";

/**
 * 日本語の文を、文節の切れ目でだけ改行して出す。
 *
 * 切れ目に `<wbr>` を入れ、`keep-all` でそれ以外の場所の改行を止める。
 * `keep-all` では止まらない、URL の `/` の後などの改行は、記号とその両隣の英数字を包んで止める(`splitKeptTogether`)。
 * 文節の中の、英数字と日本語の間の1つの空白での改行も、空白とその両隣の1文字ずつを包んで止める。
 * 枠より長い文節(URL など)だけは、`anywhere` で途中でも折り返す。包んだ部分の外の、英数字の間で折り返す。
 * 包む段落には `text-pretty` も付ける。最後の行に1文節だけが残るのを避けるため。
 * `breakPaths` を付けると、パスの中の `/` の後でも改行できる(`breakAfterPathSlashes`)。ファイルのパスを含む文で、区切りの途中で折らないため。
 * `edges` には、文の前後に並ぶ要素(`code` など)の文字を渡す。`` `GITHUB_TOKEN` を`` の「を」を、行の頭に置かないため。
 */
export function Phrases({
  text,
  breakPaths = false,
  edges = {},
}: {
  text: string;
  breakPaths?: boolean;
  edges?: PhraseEdges;
}) {
  const split = splitPhrases(text, edges);
  const phrases = breakPaths ? breakAfterPathSlashes(split) : split;
  return (
    <span className="[word-break:keep-all] [overflow-wrap:anywhere]">
      {phrases.map((phrase, index) => (
        // 同じ文からは、いつも同じ並びになるので、位置を key にしてよい。
        <Fragment key={`${index}-${phrase}`}>
          {index > 0 && needsBreakMark(phrase) && <wbr />}
          {/* 前後の要素の文字は、それに接する最初と最後の文節にだけ渡す。 */}
          {splitKeptTogether(phrase, {
            ...edges,
            before: index === 0 ? (edges.before ?? "") : "",
            after: index === phrases.length - 1 ? (edges.after ?? "") : "",
          }).map((part, partIndex) =>
            part.keepTogether ? (
              <span
                key={partIndex}
                className={keepTogetherClassName(part.text)}
              >
                {part.text}
              </span>
            ) : (
              part.text
            ),
          )}
        </Fragment>
      ))}
    </span>
  );
}
