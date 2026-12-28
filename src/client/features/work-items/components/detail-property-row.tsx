import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { HEIGHT_REVEAL } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 属性の1行(`dt` と `dd` の組)を囲む `div` の形。列は `dl` の列をそのまま使う(subgrid)。ラベルの列の幅が、どの行でもそろうため。
// 下から出る面(`BottomSheet`、`data-sheet`)の中では、行を線で区切り、値を右へ寄せる。
const PROPERTY_ROW =
  "col-span-2 grid grid-cols-subgrid items-start in-data-sheet:border-t in-data-sheet:first:border-t-0";

/**
 * 属性の行の並び。`dl` を1つ描く。行は `Property` か `RevealedProperty` にする。
 *
 * ラベルの列の幅は、全角5文字分に決める。タスクを移っても、値の左端が動かないようにするため。ラベルは5文字までにする。
 * 行どうしの間隔は、各行の上の余白で取る(`PropertyTerms`)。最初の行の上の余白は、負の余白で打ち消す。
 */
export function PropertyList({ children }: { children: ReactNode }) {
  return (
    <dl className="-mt-1 grid grid-cols-[5em_minmax(0,1fr)] gap-x-6 text-[13px] in-data-sheet:mt-0 in-data-sheet:text-base">
      {children}
    </dl>
  );
}

// 属性の1行の、ラベルと値。
// ラベルと値は、どちらも同じ最小の高さで中央に置く。値が折り返したとき、ラベルは1行目にそろう。
// `stacked` の値は、行を上から積む。1行目は、子が自分で最小の高さを持ち、ラベルと中央をそろえる。
// 行どうしの間隔は、`dl` の gap ではなく、ラベルと値の上の余白(pt-1)で取る。
// 高さごと出し入れする行(`RevealedProperty`)で、間隔も高さと一緒に動かすため。gap は、高さが 0 になっても残り、消えた瞬間に下の属性が跳ぶ。
function PropertyTerms({
  label,
  stacked,
  children,
}: {
  label: string;
  stacked: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="flex min-h-8 items-center pt-1 whitespace-nowrap text-muted-foreground in-data-sheet:min-h-12 in-data-sheet:pt-0">
        {label}
      </dt>
      <dd
        className={
          stacked
            ? "flex min-h-8 min-w-0 flex-col pt-1 in-data-sheet:min-h-12 in-data-sheet:items-end in-data-sheet:justify-center in-data-sheet:pt-0 in-data-sheet:text-right"
            : "flex min-h-8 items-center pt-1 in-data-sheet:min-h-12 in-data-sheet:justify-end in-data-sheet:pt-0 in-data-sheet:text-right"
        }
      >
        {children}
      </dd>
    </>
  );
}

export function Property({
  label,
  stacked = false,
  children,
}: {
  label: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={PROPERTY_ROW}>
      <PropertyTerms label={label} stacked={stacked}>
        {children}
      </PropertyTerms>
    </div>
  );
}

// 高さごと出し入れする属性の1行。`AnimatePresence initial={false}` の中に置く。
// 読み直しで PR ができたときや、やり直したときに、下の属性を飛ばさずに動かすため。
// 開いたときと読み直したときは、元からある行を動かさない。
// はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
// `note` は、値の下に、右の欄の幅いっぱいで出す文。広い幅の右の欄は、値の列が全角8文字ほどしかないので、長い文は値の列に収めない。
// 狭い幅は、値の列の左端にそろえる。`dd` をもう1つ置く形は、1つの `dt` に複数の `dd` を許す。
// 文があるときだけ `dd` を置き、文の出入りは、その `dd` の高さごと動かす。空の `dd` は置かない。
export function RevealedProperty({
  label,
  stacked = false,
  note,
  children,
}: {
  label: string;
  stacked?: boolean;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <m.div
      className={cn(PROPERTY_ROW, "overflow-clip [overflow-clip-margin:4px]")}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <PropertyTerms label={label} stacked={stacked}>
        {children}
      </PropertyTerms>
      <AnimatePresence initial={false}>
        {note !== undefined && (
          <m.dd
            key="note"
            className="col-start-2 min-w-0 overflow-clip [overflow-clip-margin:4px] @3xl:col-start-1 @3xl:col-span-2"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={HEIGHT_REVEAL}
          >
            {note}
          </m.dd>
        )}
      </AnimatePresence>
    </m.div>
  );
}
