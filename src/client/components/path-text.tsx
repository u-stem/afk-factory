import { Fragment } from "react";

import { breakAfterPathSlashes } from "@/client/lib/phrases";

/**
 * パスや名前を、途中で折らずに出す。
 *
 * 折り返してよい場所は、`/` の後だけにする(`<wbr>`)。`/` のない名前は、1つの塊として次の行へ送る。
 * 行より長い1つの塊だけは、あふれないように途中でも折る(`overflow-wrap: anywhere`)。包む側の `code` などには `break-all` を付けない。
 */
export function PathText({ text }: { text: string }) {
  return breakAfterPathSlashes([text]).map((segment, index) => (
    // 同じ文字列からは、いつも同じ並びになるので、位置を key にしてよい。
    <Fragment key={`${index}-${segment}`}>
      {index > 0 && <wbr />}
      {segment}
    </Fragment>
  ));
}
