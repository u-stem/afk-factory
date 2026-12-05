import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";

/**
 * 設定の画面の1行。左に名前と説明、右に操作を置く。狭い幅では縦に積む。
 *
 * 説明は、操作の見た目で分からないときだけ渡す。省くと、名前だけにする。
 * 節の最後の行は、下の余白を詰める。次の節の見出しの上の余白(mt-9)と足して、行どうしの間(上下の py-6 と区切り線)と同じにするため。
 */
export function SettingRow({
  labelId,
  title,
  description,
  children,
}: {
  labelId: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3.5 border-t border-border py-6 last:pb-3 @xl:grid-cols-[240px_minmax(0,1fr)] @xl:gap-6">
      <div>
        <h3 id={labelId} className="text-sm font-semibold">
          {title}
        </h3>
        {description !== undefined && (
          <p className="mt-1 text-[13px] text-pretty text-muted-foreground">
            <Phrases text={description} />
          </p>
        )}
      </div>
      {children}
    </div>
  );
}
