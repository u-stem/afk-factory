import { CircleMinusIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useId } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { RowHighlight } from "@/client/components/row-highlight";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import { ROW_PRESENCE } from "@/client/lib/motion";

/**
 * 登録の欄の下に置く、角丸の枠で囲んだ一覧の行。高さを動かして出入りする。
 *
 * 入ったばかりの行だけ、淡い地が消えていく。最初からある行は、この動きを飛ばして透明で描かれる(`RowList` の `initial={false}`)。
 * 中身は、左から右へ横に並ぶ。
 * `below` は、行の中身の下に出すもの(リポジトリの CI の状態など)。左右と下の余白は、置く側が持つ。
 * `group` を渡すと、行の全体を、名前の付いた1つのまとまりにする。
 * `name` はまとまりの読み上げの名前(行の対象)で、`description` は行の今の状態を言う文。
 * `arrival` が真なら、画面に着いたときに、このまとまりがフォーカスを受ける(`data-arrival-focus`、use-focus-on-navigation.ts)。
 * まとまりは、Tab の順には入らない(`tabIndex={-1}`)。見出しとログインの文と同じく、焦点の輪は出さない。
 * フォーカスを受けた後の Tab は、行の中の最初の操作へ進む。
 */
export function RowListItem({
  children,
  below,
  group,
}: {
  children: ReactNode;
  below?: ReactNode;
  group?: {
    readonly name: string;
    readonly description: string | undefined;
    readonly arrival: boolean;
  };
}) {
  const descriptionId = useId();
  const body = (
    <>
      {/* 文字の大きさは、中のリンク(ExternalLink)が受け継ぐ。 */}
      <div className="flex items-center gap-3 pt-[9px] pr-2 pb-2 pl-4 text-sm">
        {children}
      </div>
      {below}
    </>
  );
  return (
    // 高さを動かして出入りするので、li は枠だけを持ち、並びは中の div に任せる。
    // 区切り線は疑似要素で引く。border だと、高さ 0 まで縮んでも線の分だけ残るため。
    // 線は先頭の行にも引き、一覧が上の 1px で切る。先頭が入れ替わるときに、線が一瞬で出入りしないため。
    // 上の余白は線の 1px を足した 9px にする。線の上下の隙間を、どちらも 8px にそろえるため。
    // 下の行は、この行の高さに付いて上がる。`layout` で滑らせると、二重に動く。
    <m.li
      className="relative isolate overflow-hidden before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-border"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <RowHighlight />
      {group === undefined ? (
        body
      ) : (
        // 行の名前は aria-label で、状態の文は aria-describedby で伝える。読み上げでは、行の対象と今の状態が、中身より先に聞こえる。
        <div
          role="group"
          aria-label={group.name}
          aria-describedby={
            group.description === undefined ? undefined : descriptionId
          }
          tabIndex={-1}
          data-arrival-focus={group.arrival ? ANY_ARRIVAL : undefined}
          className="focus:outline-none"
        >
          {group.description !== undefined && (
            <span id={descriptionId} className="sr-only">
              {group.description}
            </span>
          )}
          {body}
        </div>
      )}
    </m.li>
  );
}

/**
 * 一覧の行の右端の「…」のメニュー。「外す」だけを持つ。行の空いたところを挟んで、右端に寄る。
 *
 * 外すと「…」が行ごと消えるので、メニューが閉じ終えたら、`focusInput` で登録の欄へフォーカスを移す。
 */
export function RemoveRowMenu({
  label,
  onRemove,
  focusInput,
}: {
  label: string;
  onRemove: () => void;
  focusInput: () => void;
}) {
  return (
    // 行の中身は伸ばさないので、空いたところはこの箱の左に置く。flex にするのは、ボタンの下に行の高さの隙間を作らないため。
    <div className="ml-auto flex">
      <MoreActionsMenu
        label={label}
        actions={[
          {
            id: "remove",
            label: "外す",
            icon: CircleMinusIcon,
            onSelect: onRemove,
            focusAfterClose: focusInput,
          },
        ]}
      />
    </div>
  );
}

/**
 * 登録の欄の下に置く、角丸の枠で囲んだ一覧。リポジトリの一覧で使う。角の丸みは、上の欄(`rounded-md`)と揃える。
 *
 * 枠と上の隙間は、1件目が入る間に現れ、最後の行が出る間に消える。0 件では、何も場所を取らない。
 * `children` には、ID を `key` にした `RowListItem` を並べる。最初からある行は動かさず、あとから入った行だけを動かす。
 */
export function RowList({
  empty,
  children,
}: {
  empty: boolean;
  children: ReactNode;
}) {
  return (
    <>
      {/* 一覧の上の隙間。1件目が伸びて入る間に開き、最後の行が縮んで出る間に閉じる。 */}
      {/* 0 件では、節が上の欄で終わる。隙間を margin にすると、0 件のときに下の節との間へ残るか、一瞬で出入りするため。 */}
      <m.div
        aria-hidden="true"
        initial={false}
        animate={{ height: empty ? 0 : 12 }}
        transition={ROW_PRESENCE}
      />
      {/* 枠と行を重ねて描く台。枠の線の下に、行の区切り線を描かないようにする(ダークでは線の色が半透明で、重なると濃くなるため)。 */}
      {/* 左右は 1px 内側に行を置き、枠の縦の線と区切り線の端を重ねない。上の 1px は ul が切り、下の 1px は下の線の場所を空ける。 */}
      {/* overflow-hidden は、行が高さ 0 のとき(動きを減らす設定で、最後の行が出ていく間)に、枠が線として残るのも切る。 */}
      <div className="relative overflow-hidden px-px">
        {/* 枠の内側の形で切る。入った行の淡い地を、枠の線と角の丸みの下に描かないため。 */}
        {/* 上の 1px は、先頭の行の区切り線。枠の上の線の下にあるので、切って描かない。 */}
        {/* 0 件では中身がなく、読み上げから外す(empty:hidden)。最後の行が出ていく間は残る。 */}
        <ul className="[clip-path:inset(1px_0_0_round_calc(var(--radius-md)-1px))] empty:hidden">
          {/* 空の一覧に入る行も動かす。 */}
          <AnimatePresence initial={false}>{children}</AnimatePresence>
        </ul>
        {/* 枠の下の線の 1px の場所。最後の行の下の隙間を、ほかの行と同じ 8px にするため。 */}
        {/* 1件目と一緒に開き、最後の行と一緒に閉じる。動きを減らす設定では、行と同じくすぐ変わる。 */}
        <m.div
          aria-hidden="true"
          initial={false}
          animate={{ height: empty ? 0 : 1 }}
          transition={ROW_PRESENCE}
        />
        {/* 一覧の枠。1件目が伸びて入る間に現れ、最後の行が縮んで出る間に消える。 */}
        {/* ul の border にすると、最初の行が DOM に入った瞬間と、最後の行が外れた瞬間に、枠が一瞬で出入りするため。 */}
        {/* 色の遷移は付けない。テーマを替えたときに、枠だけ遅れて色が変わらないようにするため。 */}
        <m.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 rounded-md border border-border"
          initial={false}
          animate={{ opacity: empty ? 0 : 1 }}
          transition={ROW_PRESENCE}
        />
      </div>
    </>
  );
}
