import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";

/**
 * 設定の画面の1行。左に名前と説明、右に操作を置く。狭い幅では縦に積む。
 * 広い幅(`@3xl`)では、左の列を広げる。長い説明が、狭い列で何行にも折れないようにするため。
 *   広げた後も、右の列に、いちばん幅のある操作(モデルの一覧)が収まる。
 *
 * 説明は、操作の見た目で分からないときだけ渡す。省くと、名前だけにする。
 * `descriptionId` を渡すと、説明にその ID を付ける。操作の部品の `aria-describedby` に結ぶため。
 * `control` を渡すと、名前を、その部品(スイッチなど)の名札(`<label>`)にする。名前を押すと、部品を押したことになる。
 *   `disabled` のときは、押せない見た目の部品に合わせて、カーソルを矢印のままにする。
 * 最初の行は、上の線を引かない。上にあるタブの下線と、2本並ぶため。そのため、行は同じ要素の直下に並べる。
 */
export function SettingRow({
  labelId,
  title,
  description,
  descriptionId,
  control,
  children,
}: {
  labelId: string;
  title: string;
  description?: string;
  descriptionId?: string;
  control?: { readonly id: string; readonly disabled: boolean };
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3.5 border-border py-6 not-first:border-t @xl:grid-cols-[240px_minmax(0,1fr)] @xl:gap-6 @3xl:grid-cols-[340px_minmax(0,1fr)]">
      <div>
        <h3 id={labelId} className="text-sm font-semibold">
          {control === undefined ? (
            title
          ) : (
            <label
              htmlFor={control.id}
              className={
                control.disabled ? "cursor-not-allowed" : "cursor-pointer"
              }
            >
              {title}
            </label>
          )}
        </h3>
        {description !== undefined && (
          <p
            id={descriptionId}
            className="mt-1 text-[13px] text-pretty text-muted-foreground"
          >
            <Phrases text={description} />
          </p>
        )}
      </div>
      {children}
    </div>
  );
}
