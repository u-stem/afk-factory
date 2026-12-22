import { useRouterState } from "@tanstack/react-router";
import { useId } from "react";

import { Switch } from "@/client/components/ui/switch";

/**
 * 終了のタブの「レビューと監査も表示」の入切。一覧の上の右寄せに、控えめに置く。
 *
 * 入切の状態は URL が持つ。読み終えるのを待たずに見た目を替えるため、終了のタブにいる間は、移り先を含む今の URL から読む。
 * ほかのタブへ移る間は、前の画面が出たままになるので、読んだ一覧の値(`shown`)を出し続ける。見た目が一瞬切れないようにするため。
 */
export function DoneReviewsSwitch({
  shown,
  onChange,
}: {
  shown: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  const inUrl = useRouterState({
    select: ({ location }) =>
      location.pathname.endsWith("/done")
        ? location.search.reviewsAndAudits === true
        : undefined,
  });
  return (
    <div className="absolute top-2 right-0 z-10 flex items-center gap-2">
      <label
        htmlFor={id}
        className="cursor-pointer text-[13px] text-muted-foreground"
      >
        レビューと監査も表示
      </label>
      {/* 押せる範囲は、設定の画面のスイッチと同じく、疑似要素で見た目の外へ広げる。 */}
      <Switch
        id={id}
        size="sm"
        checked={inUrl ?? shown}
        onCheckedChange={onChange}
        className="relative after:absolute after:-inset-2 after:content-['']"
      />
    </div>
  );
}
