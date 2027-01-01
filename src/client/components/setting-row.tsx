import { type ReactNode, use } from "react";

import { SettingHeadingLevel } from "@/client/components/setting-group";
import { WrappedText } from "@/client/components/wrapped-text";
import { cn } from "@/client/lib/utils";

/**
 * 操作の置き方。
 *
 * - `side`: 広い箱では、行の右端に置く。狭い箱では、名前の下に置く。欄と選択欄に使う
 * - `inline`: 幅によらず、行の右端に置く。スイッチのような小さな操作に使う
 * - `stack`: 幅によらず、名前の下に、行の幅いっぱいに置く。パスやコマンドの箱のような、幅の要るものに使う
 */
type Layout = "side" | "inline" | "stack";

const COLUMNS: Readonly<Record<Layout, string>> = {
  side: "items-center @xl:grid-cols-[minmax(0,1fr)_auto]",
  inline: "items-center grid-cols-[minmax(0,1fr)_auto]",
  stack: "",
};

const TEXT_GAP: Readonly<Record<Layout, string>> = {
  side: "pb-3 @xl:pb-0",
  inline: "",
  stack: "pb-3",
};

/**
 * 操作の下に、行の幅いっぱいに置くもの(エラー、添え書き、「既定に戻す」)に付けるクラス。
 *
 * 操作が右端にあるとき、その細い幅の中で文を折り返さないため。
 */
export const SETTING_ROW_BELOW = "col-span-full min-w-0";

/**
 * 設定の画面の1行。左に名前と説明、右に操作を置く。行は、`SettingGroup` の直下に並べる。
 *
 * 説明は、操作の見た目で分からないときだけ渡す。省くと、名前だけにする。
 * `descriptionId` を渡すと、説明にその ID を付ける。操作の部品の `aria-describedby` に結ぶため。
 * `note` には、今の様子(使用率、版など)を渡す。説明の下に、同じ列で並べる。
 * `control` を渡すと、名前を、その部品(スイッチなど)の名札(`<label>`)にする。名前を押すと、部品を押したことになる。
 *   `disabled` のときは、押せない見た目の部品に合わせて、カーソルを矢印のままにする。
 * `children` は、操作と、その下に置くもの(`SETTING_ROW_BELOW`)である。欄を包む `<form>` は、`contents` にして、中身を行の升目に並べる。
 * 最初の行は、上の線を引かない。箱の枠線と、2本並ぶため。
 */
export function SettingRow({
  labelId,
  title,
  description,
  descriptionId,
  note,
  control,
  layout = "side",
  children,
}: {
  labelId: string;
  title: ReactNode;
  description?: string | undefined;
  descriptionId?: string;
  note?: ReactNode;
  control?: { readonly id: string; readonly disabled: boolean };
  layout?: Layout;
  children?: ReactNode;
}) {
  const Heading = `h${use(SettingHeadingLevel)}` as const;
  return (
    <div
      className={cn(
        "grid gap-x-6 border-border px-4 py-3.5 not-first:border-t",
        COLUMNS[layout],
      )}
    >
      {/* 操作が下に来るときの間は、名前の列が持つ。升目の間(gap-y)で取ると、空の添え書きの上にも間が空く。 */}
      <div className={cn("min-w-0", TEXT_GAP[layout])}>
        <Heading id={labelId} className="text-sm font-semibold">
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
        </Heading>
        {description !== undefined && (
          <p
            id={descriptionId}
            className="mt-0.5 text-note text-pretty text-muted-foreground"
          >
            <WrappedText text={description} />
          </p>
        )}
        {note !== undefined && (
          <div className="mt-0.5 text-note text-pretty text-muted-foreground tabular-nums">
            {note}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
