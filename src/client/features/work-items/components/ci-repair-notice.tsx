import { CircleXIcon } from "lucide-react";

import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import type { CiRepairNotice as Notice } from "@/shared/ci-repair-text";

/**
 * 作業項目の詳細の、CI の失敗の知らせ。「状況」のタブの、PR の衝突の知らせの下に置く。
 *
 * 題に今の様子を、下の行に、原因か、調べ始めない理由と、次にすることを出す。
 * 前の先頭の失敗は、新しい順に、短い SHA を付けて、下に並べる。
 * 失敗がないとき(`notice` が undefined)は、枠を出さない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。落ちたことは、人の出番の通知でも知らせるため。
 *
 * @param props `notice` は、出す知らせ。
 */
export function CiRepairNotice({ notice }: { notice: Notice | undefined }) {
  return (
    <ItemNotice
      label="CI の失敗"
      notice={
        notice === undefined
          ? undefined
          : {
              icon: CircleXIcon,
              title: notice.title,
              detail: notice.detail,
              ...(notice.earlier.length === 0
                ? {}
                : { body: <EarlierFailures earlier={notice.earlier} /> }),
            }
      }
    />
  );
}

function EarlierFailures({ earlier }: Pick<Notice, "earlier">) {
  return (
    <ul className="flex flex-col gap-1 text-muted-foreground">
      {earlier.map(({ head, text }) => (
        <li key={head}>
          <code className="font-mono">{head}</code> {text}
        </li>
      ))}
    </ul>
  );
}
