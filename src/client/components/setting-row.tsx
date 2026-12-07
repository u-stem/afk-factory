import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";

/**
 * 設定の画面の1行。左に名前と説明、右に操作を置く。狭い幅では縦に積む。
 *
 * 説明は、操作の見た目で分からないときだけ渡す。省くと、名前だけにする。
 * 最初の行は、上の線を引かない。上にあるタブの下線と、2本並ぶため。そのため、行は同じ要素の直下に並べる。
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
    <div className="grid gap-3.5 border-border py-6 not-first:border-t @xl:grid-cols-[240px_minmax(0,1fr)] @xl:gap-6">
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
