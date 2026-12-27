import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { BackLink } from "@/client/components/back-link";
import { useHeaderSlot } from "@/client/components/header-slot";
import {
  type PageCommandGroup,
  useProvidePageCommands,
} from "@/client/components/page-commands";
import { Phrases } from "@/client/components/phrases";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import type { ScreenLink } from "@/client/lib/back-target";
import { cn } from "@/client/lib/utils";

// `aside` か `wide` のある画面も、左端はほかの画面の枠(max-w-4xl、56rem)にそろえ、右へだけ広げる。画面を移っても、見出しの左端が動かないようにするため。
// 66rem は、本文の列が 41.5rem(664px)になる幅である。決め方は docs/ui/detail.md の「本文の幅」にある。
// 左の余白を持つので、幅は指定せず、残りに合わせる。`w-full` を付けると、余白の分だけ右へはみ出す。
function frameClassName(extended: boolean): string {
  return extended
    ? "ml-[max(0px,calc((100%-56rem)/2))] max-w-[66rem]"
    : "mx-auto w-full max-w-4xl";
}

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。`aside` か `wide` のある画面だけは、左端をそのままに、右へ広げる。
 * 見出しは、文節の切れ目でだけ改行する。
 * 中の行の組み方は、サイドバーの開閉で変わる本文の幅に合わせられるよう、コンテナクエリの基準にする。
 *
 * 見出しは、画面を移ったあとに、ほかに受ける要素がなければフォーカスを受け取る。そのため `tabIndex={-1}` を付けている。
 *
 * `aside` を渡すと、広い幅では見出しと本文の右に、幅の決まった欄として並べる。
 * 狭い幅では見出しの下に置き、その下に本文を始める。区切り線は引かない(本文の先頭のタブの下線と2本並ぶため)。
 * 読み上げの順は、どちらの幅でも見出し、`aside`、タブ、本文になる。
 *
 * `titleNote` を渡すと、見出しのすぐ上に、見出しに添える1行を置く。
 * DOM の並びは見出しを先にする。画面を移ったあとに見出しがフォーカスを受けてから、続けて読まれるようにするため。
 *
 * `back` を渡すと、アプリの枠の上の帯の左端に「戻る」(`BackLink`)を、ポータルで描く。
 * `toolbar` を渡すと、上の帯の右端に、ポータルで描く。
 * どちらも中身は画面の部品の木に残るので、状態とイベントは画面の部品が持つ。
 * `pinsHeader` を渡すと、上の帯が、中身を変えずに、画面の上に留まる。
 * 長い本文を読んでいる途中でも、「戻る」と操作まで戻らずに済むようにするため。
 * 読み上げの順は、帯、見出し、本文になる。
 *
 * `tabs` を渡すと、見出しの下、本文の上にタブの並び(`PageTabs`)を置く。`aside` があるときは、本文の列の上に置く。
 *
 * `commands` を渡すと、⌘K のコマンドパレットに、この画面だけのコマンドを足す。画面を離れると消える。
 *
 * @param back 「戻る」が、直前の画面がわからないとき(直接開いたときなど)に移る、上の階層の行き先と名前。省くと「戻る」を置かない。
 * @param compactBack true なら、狭い幅(sm 未満)で「戻る」を矢印だけにする。上の帯の右端に操作が多く、収まらない画面で使う。
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。長いときは折り返す。
 * @param titleNote 見出しのすぐ上に添える1行。対象の状態など、最初に目に入れたいものに使う。
 * @param pinsHeader 上の帯を、画面の上に留めるか。`back` のある画面だけで使う。
 * @param aside 画面の対象の属性など、本文の横に添える欄。
 * @param wide `aside` のある画面と同じだけ、右へ広げるか。横に列の多い一覧で使う。
 * @param toolbar 上の帯の右端に置く、その画面の操作。広い幅でも狭い幅でも、同じ場所に出す。
 * @param commands コマンドパレットに足す、この画面のコマンド。`useMemo` で保ったものを渡す。
 * @param children 見出しより下の本文。`aside` があるときは、上の余白を `Page` が付けるので、`children` の側では付けない。
 */
export function Page({
  back,
  compactBack = false,
  title,
  titleNote,
  pinsHeader = false,
  aside,
  wide = false,
  toolbar,
  tabs,
  commands,
  children,
}: {
  back?: ScreenLink;
  compactBack?: boolean;
  title: string;
  titleNote?: ReactNode;
  pinsHeader?: boolean;
  aside?: ReactNode;
  wide?: boolean;
  toolbar?: ReactNode;
  tabs?: ReactNode;
  commands?: PageCommandGroup | undefined;
  children?: ReactNode;
}) {
  useDocumentTitle(title);
  const startSlot = useHeaderSlot("start");
  const endSlot = useHeaderSlot("end");
  useProvidePageCommands(commands);

  return (
    <div
      className={cn(
        "@container px-5 pt-2 pb-12 md:px-12",
        frameClassName(wide || aside !== undefined),
      )}
    >
      {/* 置き場がまだ無い描画でも、「戻る」と操作が遅れて現れない理由は `HeaderSlotProvider` にある。 */}
      {back !== undefined &&
        startSlot !== null &&
        createPortal(
          // 印があると、上の帯が画面の上に留まる(`HeaderBar`)。
          <div data-pins-header={pinsHeader ? "" : undefined}>
            <BackLink parent={back} compact={compactBack} />
          </div>,
          startSlot,
        )}
      {toolbar !== undefined &&
        endSlot !== null &&
        createPortal(toolbar, endSlot)}
      {/* 欄が見出しより高くなっても、見出しと本文の間を空けないよう、余りの高さは本文の行に回す。 */}
      {/* 欄の幅は、全角5文字のラベル(「プロダクト」)の列と、2桁の日の登録日時の値が、1行に収まる幅にする。 */}
      {/* 5文字より長いラベルは、列を広げず、文節の切れ目で折り返す。 */}
      <div
        className={
          aside === undefined
            ? undefined
            : "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_16rem] @3xl:grid-rows-[auto_1fr] @3xl:gap-x-10"
        }
      >
        {/* 見出しの行には、見出しだけを置く。画面の操作は、上の帯の右(`toolbar`)に置く。 */}
        <div data-page-heading className="flex flex-col-reverse gap-2.5">
          <h1
            tabIndex={-1}
            className="text-[28px] leading-tight font-bold tracking-tight text-pretty focus:outline-none"
          >
            <Phrases text={title} />
          </h1>
          {titleNote}
        </div>
        {aside !== undefined && (
          // 広い幅では、上端を見出しにそろえ、本文の列との境に縦の線を引く。
          // 中身は線の内側で、スクロールしても見える位置に留める。
          // 留める位置は、開いたときの位置と同じで、上の帯のすぐ下である。読み進めても、欄が動かないようにするため。
          // 中身の最初の行は、見出しに添える1行(`titleNote`)より高いので、少し(1px)上げて、縦の中央をそろえる。留める位置も、同じだけ上げる。
          // 狭い幅では、欄の下に区切り線を引かない。すぐ下のタブの並びの下線と、2本並ぶため。
          <div className="mt-6 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:mt-0 @3xl:border-l @3xl:pl-6">
            <div className="@3xl:sticky @3xl:top-[calc(var(--header-top)+4rem-1px)] @3xl:-mt-px">
              {aside}
            </div>
          </div>
        )}
        <div
          className={aside === undefined ? undefined : "mt-6 @3xl:col-start-1"}
        >
          {/* 見出しとの間は、`aside` があるときは本文の列の余白(mt-6)で取る。どちらでも同じ間にするため。 */}
          {tabs !== undefined && (
            <div className={aside === undefined ? "mt-6" : undefined}>
              {tabs}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
