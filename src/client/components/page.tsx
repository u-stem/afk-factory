import { AnimatePresence, m } from "motion/react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { BackLink } from "@/client/components/back-link";
import {
  HEADER_HEIGHT_PX,
  PINNED_HEADER_TOP_PX,
  useHeaderSlot,
} from "@/client/components/header-slot";
import {
  type PageCommandGroup,
  useProvidePageCommands,
} from "@/client/components/page-commands";
import { Phrases } from "@/client/components/phrases";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import { useIsMobile } from "@/client/hooks/use-mobile";
import { useScrolledUnder } from "@/client/hooks/use-scrolled-under";
import type { ScreenLink } from "@/client/lib/back-target";
import { SELECTION_FADE } from "@/client/lib/motion";

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。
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
 * `barTitle` を渡すと、上の帯が画面の上に留まり、見出しが帯の下に隠れた後だけ、帯の「戻る」と操作の間に出る。
 * 長い本文を読んでいる途中でも、何の画面かを見失わず、操作まで戻らずに済むようにするため。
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
 * @param barTitle 見出しが隠れた後に、上の帯に出す1行。見出しと同じことを言うものにする。読み上げからは外す。
 * @param aside 画面の対象の属性など、本文の横に添える欄。
 * @param toolbar 上の帯の右端に置く、その画面の操作。広い幅でも狭い幅でも、同じ場所に出す。
 * @param commands コマンドパレットに足す、この画面のコマンド。`useMemo` で保ったものを渡す。
 * @param children 見出しより下の本文。`aside` があるときは、上の余白を `Page` が付けるので、`children` の側では付けない。
 */
export function Page({
  back,
  compactBack = false,
  title,
  titleNote,
  barTitle,
  aside,
  toolbar,
  tabs,
  commands,
  children,
}: {
  back?: ScreenLink;
  compactBack?: boolean;
  title: string;
  titleNote?: ReactNode;
  barTitle?: ReactNode;
  aside?: ReactNode;
  toolbar?: ReactNode;
  tabs?: ReactNode;
  commands?: PageCommandGroup | undefined;
  children?: ReactNode;
}) {
  useDocumentTitle(title);
  const startSlot = useHeaderSlot("start");
  const endSlot = useHeaderSlot("end");
  const heading = useRef<HTMLHeadingElement>(null);
  useProvidePageCommands(commands);

  return (
    // 列の幅は、ほかの画面と同じ枠の中で分ける。画面を移っても、見出しの左端が動かないようにするため。
    <div className="@container mx-auto w-full max-w-4xl px-5 pt-2 pb-12 md:px-12">
      {/* 置き場がまだ無い描画でも、「戻る」と操作が遅れて現れない理由は `HeaderSlotProvider` にある。 */}
      {barTitle === undefined ? (
        back !== undefined &&
        startSlot !== null &&
        createPortal(
          <BackLink parent={back} compact={compactBack} />,
          startSlot,
        )
      ) : (
        <PinnedBar
          back={back}
          compactBack={compactBack}
          heading={heading}
          title={barTitle}
        />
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
        <div className="flex flex-col-reverse gap-2.5">
          <h1
            ref={heading}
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

// 上の帯を画面の上に留め(`data-pins-header`、`HeaderBar`)、見出しが帯の下に隠れた後だけ、題を出す。
// 題は見出しと同じことを言うので、読み上げからは外す。
// 題が出ている間は、「戻る」を矢印だけにする。戻り先の題と今の題が並ぶと、どちらを開いているのか分からないため。
// 「戻る」の文字は、題が消え終わってから戻す。先に戻すと、消えていく途中の題が、文字の幅だけ右へ飛ぶため。
function PinnedBar({
  back,
  compactBack,
  heading,
  title,
}: {
  back: ScreenLink | undefined;
  compactBack: boolean;
  heading: RefObject<HTMLElement | null>;
  title: ReactNode;
}) {
  const startSlot = useHeaderSlot("start");
  const titleSlot = useHeaderSlot("title");
  const isMobile = useIsMobile();
  const headingHidden = useScrolledUnder(
    heading,
    HEADER_HEIGHT_PX + (isMobile ? 0 : PINNED_HEADER_TOP_PX),
  );
  const [titleLeft, setTitleLeft] = useState(true);
  if (headingHidden && titleLeft) setTitleLeft(false);
  return (
    <>
      {back !== undefined &&
        startSlot !== null &&
        createPortal(
          <BackLink
            parent={back}
            compact={compactBack}
            collapsed={!titleLeft}
          />,
          startSlot,
        )}
      {titleSlot !== null &&
        createPortal(
          <div
            aria-hidden
            data-pins-header={headingHidden ? "title" : ""}
            className="px-2"
          >
            <AnimatePresence
              initial={false}
              onExitComplete={() => setTitleLeft(true)}
            >
              {headingHidden && (
                <m.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={SELECTION_FADE}
                >
                  {title}
                </m.div>
              )}
            </AnimatePresence>
          </div>,
          titleSlot,
        )}
    </>
  );
}
