import { Fragment } from "react";

import {
  breakAfterPathSlashes,
  splitKeptParts,
} from "@/client/lib/wrapped-text";

/**
 * 折り返しうる文を出す。ふつうの日本語と同じく、言葉の途中でも改行する。
 *
 * URL やパス、数と単位など、離すと読めない並びだけを包み、途中で改行させない(`splitKeptParts`)。
 * 枠より長い並び(URL など)だけは、`wrap-anywhere` で途中でも折り返す。包んだ部分の外の、英数字の間で折り返す。
 * 包む段落には `text-pretty` も付ける。最後の行に数文字だけが残るのを、整えられるブラウザで避けるため。
 * `breakPaths` を付けると、パスの中の `/` の後でも改行できる(`breakAfterPathSlashes`)。ファイルのパスを含む文で、区切りの途中で折らないため。
 * 真ん中にそろえた短い文は、`Phrases` で出す。
 */
export function WrappedText({
  text,
  breakPaths = false,
}: {
  text: string;
  breakPaths?: boolean;
}) {
  const pieces = breakPaths ? breakAfterPathSlashes(text) : [text];
  return (
    <span className="wrap-anywhere">
      {pieces.map((piece, index) => (
        // 同じ文からは、いつも同じ並びになるので、位置を key にしてよい。
        <Fragment key={`${index}-${piece}`}>
          {index > 0 && <wbr />}
          {splitKeptParts(piece).map((part, at) =>
            part.keepTogether ? (
              <span key={at} className="whitespace-nowrap">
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
