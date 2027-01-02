import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { BackLink } from "@/client/components/back-link";
import { useHeaderSlot } from "@/client/components/header-slot";
import {
  type PageCommandGroup,
  useProvidePageCommands,
} from "@/client/components/page-commands";
import {
  TabBodies,
  type TabPanels,
  TabSwipe,
} from "@/client/components/tab-swipe";
import { WrappedText } from "@/client/components/wrapped-text";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import type { ScreenLink } from "@/client/lib/back-target";

/**
 * 上の帯の左端に、「戻る」をポータルで描く。`Page` を使わない画面(ドキュメント)が、直に置く。
 *
 * @param back 直前の画面がわからないときに移る、上の階層の行き先と名前。
 * @param pinsHeader 上の帯を、画面の上に留めるか。
 */
export function HeaderBack({
  back,
  pinsHeader = false,
}: {
  back: ScreenLink;
  pinsHeader?: boolean;
}) {
  const startSlot = useHeaderSlot("start");
  if (startSlot === null) return null;
  return createPortal(
    // 印があると、上の帯が画面の上に留まる(`HeaderBar`)。
    <div data-pins-header={pinsHeader ? "" : undefined}>
      <BackLink parent={back} />
    </div>,
    startSlot,
  );
}

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * どの画面も、同じ幅の枠を中央に置く。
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
 * `tabs` を渡すと、見出しの下にタブの並び(`PageTabs`)を、その下にタブの本文を置く。`aside` があるときは、本文の列の上に置く。
 * そのとき `children` は、タブの並びと本文の間に置く。読み込み中の骨組みなど、どのタブにも共通のものに使う。
 *
 * `commands` を渡すと、⌘K のコマンドパレットに、この画面だけのコマンドを足す。画面を離れると消える。
 *
 * `pullArea` を渡すと、見出しの上に置く。スマホの幅で、画面の先頭を下へ引いたときに開くもの(一覧の同期)に使う。
 *
 * @param back 「戻る」が、直前の画面がわからないとき(直接開いたときなど)に移る、上の階層の行き先と名前。省くと「戻る」を置かない。
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。長いときは折り返す。
 * @param titleNote 見出しのすぐ上に添える1行。対象の状態など、最初に目に入れたいものに使う。
 * @param titleEnd 見出しと同じ行の右端に置くもの。画面に並ぶものの見せ方(一覧のフィルター)だけを置く。
 * @param underTitle 見出しのすぐ下に添える行。スマホの幅で、属性の欄(`aside`)の代わりに置く、短い事実の並びなど。
 * @param pinsHeader 上の帯を、画面の上に留めるか。`back` か `toolbar` のある画面だけで使う。
 * @param pullArea 画面の先頭を下へ引いたときに、見出しの上に開く所。閉じている間は、高さを取らないものを渡す。
 * @param aside 画面の対象の属性など、本文の横に添える欄。
 * @param toolbar 上の帯の右端に置く、その画面の操作。広い幅でも狭い幅でも、同じ場所に出す。
 * @param commands コマンドパレットに足す、この画面のコマンド。`useMemo` で保ったものを渡す。
 * @param tabs タブの並びと、タブごとの本文。
 * @param children 見出しより下の本文。`aside` があるときは、上の余白を `Page` が付けるので、`children` の側では付けない。
 */
export function Page({
  back,
  title,
  titleNote,
  titleEnd,
  underTitle,
  pinsHeader = false,
  pullArea,
  aside,
  toolbar,
  tabs,
  commands,
  children,
}: {
  back?: ScreenLink;
  title: string;
  titleNote?: ReactNode;
  titleEnd?: ReactNode;
  underTitle?: ReactNode;
  pinsHeader?: boolean;
  pullArea?: ReactNode;
  aside?: ReactNode;
  toolbar?: ReactNode;
  tabs?: { readonly list: ReactNode; readonly panels: TabPanels } | undefined;
  commands?: PageCommandGroup | undefined;
  children?: ReactNode;
}) {
  useDocumentTitle(title);
  const endSlot = useHeaderSlot("end");
  useProvidePageCommands(commands);

  return (
    // どの画面も、同じ幅の枠を真ん中に置く。画面を移っても、見出しの左端が動かず、片側だけが空かないようにするため。
    // 66rem は、`aside` のある画面で、本文の列が 41.5rem(664px)になる幅である。決め方は docs/ui/detail.md の「本文の幅」にある。
    <div className="@container mx-auto w-full max-w-[66rem] px-5 pt-2 pb-12 md:px-12">
      {/* 置き場がまだ無い描画でも、「戻る」と操作が遅れて現れない理由は `HeaderSlotProvider` にある。 */}
      {back !== undefined && <HeaderBack back={back} pinsHeader={pinsHeader} />}
      {toolbar !== undefined &&
        endSlot !== null &&
        createPortal(
          back === undefined && pinsHeader ? (
            <div data-pins-header="">{toolbar}</div>
          ) : (
            toolbar
          ),
          endSlot,
        )}
      {pullArea}
      {/* 欄が見出しより高くなっても、見出しと本文の間を空けないよう、余りの高さは本文の行に回す。 */}
      {/* 欄の幅は、全角5文字のラベル(「プロダクト」)の列と、2桁の日の登録日時の値が、1行に収まる幅にする。 */}
      {/* 5文字より長いラベルは、列を広げず、折り返す。 */}
      <div
        className={
          aside === undefined
            ? undefined
            : "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_16rem] @3xl:grid-rows-[auto_1fr] @3xl:gap-x-10"
        }
      >
        {/* 画面の操作は、見出しの行ではなく、上の帯の右(`toolbar`)に置く。 */}
        <div data-page-heading>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 flex-col-reverse gap-2.5">
              <h1
                tabIndex={-1}
                className="text-[28px] leading-tight font-bold tracking-tight text-pretty focus:outline-none"
              >
                <WrappedText text={title} />
              </h1>
              {titleNote}
            </div>
            {titleEnd}
          </div>
          {underTitle}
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
          {tabs === undefined ? (
            children
          ) : (
            <TabSwipe>
              <div className={aside === undefined ? "mt-6" : undefined}>
                {tabs.list}
              </div>
              {children}
              <TabBodies panels={tabs.panels} />
            </TabSwipe>
          )}
        </div>
      </div>
    </div>
  );
}
