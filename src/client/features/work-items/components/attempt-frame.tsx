import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { AttemptPullRequest } from "@/client/features/work-items/components/attempt-header-parts";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import {
  HEIGHT_REVEAL,
  ROW_PRESENCE,
  SIDEBAR_LABEL_TRANSITION,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 回の中身のうち、結果によって替わる部分。上の段階の並びとの間(pt-3)も、高さが動く箱の中に持たせる。
// はみ出しは切るが、切る縁を外へ広げ、リンクや出力の箱のフォーカスの輪を切らない。
export function BodyPart({ children }: { children: ReactNode }) {
  return (
    <m.div
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <div className="pt-3">{children}</div>
    </m.div>
  );
}

// 回の見出しの行。左に回数と結果、右に添え書き。幅が足りなければ、添え書きは次の行の左端に回る(justify-between)。
// 出す PR があれば(attemptPullRequestOf)、その下に PR の行を付け足す。
// 1行目の中央は、左の列の点の箱(mt-3 の 16px)の中央にそろえる(py-2.5 と 20px の行)。
// 右端の矢印の場所は、開けない回でも空けておく。添え書きの右端を、どの回でもそろえるため。
function AttemptHeaderRow({
  pullRequest,
  reportNote,
  title,
  meta,
  chevron,
  className,
}: {
  pullRequest: CurrentPullRequest | undefined;
  reportNote: ReactNode;
  title: ReactNode;
  meta: ReactNode;
  chevron: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative -mx-2 flex items-start gap-x-3 rounded-md px-2 py-2.5 text-sm leading-5",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
          {title}
          {meta}
        </div>
        {pullRequest !== undefined && (
          <AttemptPullRequest pullRequest={pullRequest} />
        )}
        {reportNote}
      </div>
      <span className="flex h-5 shrink-0 items-center">{chevron}</span>
    </div>
  );
}

// 回の1つ分の枠。左の列に、回の点と、次の回へつなぐ縦の線を置く。右の列に、見出しと中身を置く。
// 新しい回は、高さ 0 から伸びて入る(一覧の行と同じ ROW_PRESENCE)。下の回を飛ばさずに押し下げるため。
// 開いたときと読み直したときは、元からある回を動かさない(外の AnimatePresence の initial={false})。
// 実行を始めていない依頼の回は、依頼を取り消したときと、実行に替わるときに、縮んで出る。
export function AttemptItem({
  newest,
  last,
  children,
}: {
  newest: boolean;
  last: boolean;
  children: ReactNode;
}) {
  return (
    <m.li
      className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div aria-hidden="true" className="flex flex-col items-center">
        {/* 点の中心を、見出しの行(min-h-10)の中央にそろえる。 */}
        {/* 状態は見出しの結果の文で1回だけ伝えるので、点は回の並びだけを表す。一番新しい回を塗り、ほかは輪にする。 */}
        {/* 輪は、段階の並びのまだの段階の輪(StageMark)と同じ線にする。 */}
        <span className="mt-3 grid h-4 place-items-center">
          <span
            className={cn(
              "size-[9px] rounded-full",
              newest
                ? "bg-foreground"
                : "border-[1.5px] border-muted-foreground/50",
            )}
          />
        </span>
        {/* 線は、点の箱から mt-3 離して始める。次の回の点は、その回の上端から mt-3 と点の箱の余白の下にあるので、上と下の点との間がどちらも同じになる。 */}
        {/* ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする。 */}
        {!last && (
          <span className="mt-3 w-px flex-1 bg-border dark:bg-muted-foreground/30" />
        )}
      </div>
      {/* 回どうしの間は、下の余白で取る。中身が高さごと動いても、間が一緒に動くため。 */}
      <div className={cn("min-w-0", !last && "pb-5")}>{children}</div>
    </m.li>
  );
}

// 回の見出し。開ける回は、見出しの行のどこを押しても開閉する。開けない回は、文字だけを出す。
export function AttemptHeader({
  expandable,
  open,
  onToggle,
  bodyId,
  pullRequest,
  reportNote,
  title,
  meta,
}: {
  expandable: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  bodyId: string;
  pullRequest: CurrentPullRequest | undefined;
  reportNote: ReactNode;
  title: ReactNode;
  meta: ReactNode;
}) {
  if (!expandable) {
    return (
      <AttemptHeaderRow
        pullRequest={pullRequest}
        reportNote={reportNote}
        title={title}
        meta={meta}
        chevron={<span aria-hidden="true" className="size-4 shrink-0" />}
      />
    );
  }
  return (
    <AttemptHeaderRow
      pullRequest={pullRequest}
      reportNote={reportNote}
      className="transition-[background-color] hover:bg-accent/60 active:bg-accent"
      title={
        // 見出しの行のどこを押しても開閉するよう、ボタンの押せる面(after)を行いっぱいに広げる。
        // 焦点の輪も、その面に出す。
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onToggle(!open)}
          className="text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
        >
          {title}
        </button>
      }
      meta={meta}
      chevron={
        // 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。
        <m.span
          aria-hidden="true"
          className="inline-flex text-muted-foreground"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
      }
    />
  );
}

// 回の中身を、高さごと出し入れする箱。開いたときと読み直したときは、元から開いている中身を動かさない。
// 中身は高さごと出し入れする。動きを減らす設定では、高さはすぐ変わり、不透明度だけが動く。
// 見出しとの間(pt-2)も、高さが動く箱の中に持たせる。
// はみ出しは切るが、切る縁を外へ広げ、リンクや出力の箱のフォーカスの輪を切らない。
// 段階の並びの最初の名前(「準備」)は、印を中央に置くので、左へ数 px 出る。箱の側も左へ 8px 広げ(`-ml-2`)、中身を同じだけ戻す(`pl-2`)。
// 切る縁の指定(`overflow-clip-margin`)だけでは、それを使わない WebKit(iPhone)で、字の左端が切れる。
export function AttemptBody({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.div
          key="body"
          className="-ml-2 overflow-clip pl-2 [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          <div className="pt-2">{children}</div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
