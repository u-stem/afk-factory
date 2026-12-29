import { CircleMinusIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useId } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { RowHighlight } from "@/client/components/row-highlight";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import { ROW_PRESENCE } from "@/client/lib/motion";

/**
 * 登録の欄と同じ箱に並べる、一覧の行。高さを動かして出入りする。
 *
 * 入ったばかりの行だけ、淡い地が消えていく。最初からある行は、この動きを飛ばして透明で描かれる(`RowList` の `initial={false}`)。
 * 中身は、左から右へ横に並ぶ。
 * `below` は、行の中身の下に出すもの(リポジトリを使えない理由など)。左右と下の余白は、置く側が持つ。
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
    // 線は先頭の行にも引く。上の欄と分けるためである。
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

/** 一覧の上に置く、登録の欄を包む箱のクラス。余白を、設定の行(`SettingRow`)にそろえる。 */
export const ROW_LIST_FIELD = "px-4 py-3.5";

/**
 * 登録の欄の下に続ける一覧。欄と一緒に、設定の箱(`SettingGroup`)の中に置く。
 *
 * `children` には、ID を `key` にした `RowListItem` を並べる。最初からある行は動かさず、あとから入った行だけを動かす。
 */
export function RowList({ children }: { children: ReactNode }) {
  return (
    // 入った行の淡い地と、行の下の帯の地を、箱の下の角の丸みで切る。欄から開く候補の一覧も切るので、箱のほうでは切らない。
    // 行がないときは、読み上げから外す(empty:hidden)。
    <ul className="overflow-hidden rounded-b-[calc(var(--radius-xl)-1px)] empty:hidden">
      {/* 空の一覧に入る行も動かす。 */}
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </ul>
  );
}
