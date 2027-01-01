import { Fragment } from "react";

import {
  breakAfterPathSlashes,
  splitAfterHyphens,
} from "@/client/lib/wrapped-text";

/**
 * パスや名前を、途中で折らずに出す。
 *
 * 折り返してよい場所は、`/` の後だけにする(`<wbr>`)。`/` のない名前は、1つの塊として次の行へ送る。
 * ハイフンの後では折らない。ハイフンの後ろの片の前に、WORD JOINER の疑似要素を置く(`keep-with-previous`)。
 * 疑似要素なので、写しても文字に入らない。
 * 行より長い1つの塊だけは、あふれないように途中でも折る(`overflow-wrap: anywhere`)。包む側の `code` などには `break-all` を付けない。
 */
export function PathText({ text }: { text: string }) {
  // 同じ文字列からは、いつも同じ並びになるので、位置を key にしてよい。
  return breakAfterPathSlashes(text).map((segment, index) => (
    <Fragment key={`${index}-${segment}`}>
      {index > 0 && <wbr />}
      {splitAfterHyphens(segment).map((piece, at) =>
        at === 0 ? (
          piece
        ) : (
          <span key={`${at}-${piece}`} className="keep-with-previous">
            {piece}
          </span>
        ),
      )}
    </Fragment>
  ));
}
