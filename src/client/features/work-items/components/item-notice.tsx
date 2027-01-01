import type { LucideIcon } from "lucide-react";
import { AnimatePresence, useIsPresent } from "motion/react";
import type { ReactNode } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { StateSwap } from "@/client/components/state-swap";
import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 詳細の知らせの枠に出す中身。アイコンと、題と、その下の説明。
 *
 * `body` は、説明と操作の間に置く中身。題と説明より長いものを見せる知らせだけが持つ。
 * `action` は、説明の下に置く操作を作る関数。ある知らせだけが持つ。題と説明が替わるときは、操作も一緒に置き換わる。
 * 引数の `present` は、枠が残っているか。枠が出ていく間は false で、操作は、押しても何もしない見た目と挙動にする。
 * 題と説明を置き換える箱(`StateSwap`)の中では、枠が出ていくことを知れない(`useIsPresent`)ので、枠の側から渡す。
 */
export type ItemNoticeContent = {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly detail: string;
  readonly body?: ReactNode;
  readonly action?: (present: boolean) => ReactNode;
};

// 枠の中身。出ていく間かを、操作に渡すため、`HeightReveal` の子として描く。
function NoticeBody({
  label,
  notice,
}: {
  label: string;
  notice: ItemNoticeContent;
}) {
  const present = useIsPresent();
  return (
    <div
      role="note"
      aria-label={label}
      className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
    >
      <StateSwap swapKey={`${notice.title} ${notice.detail}`}>
        <p className="flex items-start gap-2.5 text-pretty">
          <notice.icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <span className="min-w-0">
            <WrappedText text={notice.title} />
          </span>
        </p>
        <p className="mt-1 ml-6.5 text-note text-muted-foreground text-pretty">
          <WrappedText text={notice.detail} />
        </p>
        {notice.body !== undefined && (
          <div className="mt-3 ml-6.5 text-note leading-5">{notice.body}</div>
        )}
        {notice.action !== undefined && (
          <div className="mt-3 ml-6.5">{notice.action(present)}</div>
        )}
      </StateSwap>
    </div>
  );
}

/**
 * タスクの詳細の、知らせの帯の下に置く、控えめな知らせの枠。
 *
 * 題の下の行に、何が起きていて、どうすればよいかを出す。操作は、持つ知らせだけが、説明の下に置く(`action`)。
 * 知らせの重さは、アイコンで伝える。色では分けない。
 * 見た目は、知らせの帯と同じ控えめなトークンにする。
 * 中身がないとき(`notice` が undefined)は、枠を出さない。
 * 枠の出入りは高さごと動かす。文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない枠を動かさない。
 * 読み上げの領域(`aria-live`)にはしない。出すかどうかは、使う側が決める。
 *
 * @param props `label` は、枠の読み上げの名前。`notice` は、出す中身。
 */
export function ItemNotice({
  label,
  notice,
}: {
  label: string;
  notice: ItemNoticeContent | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {notice !== undefined && (
        <HeightReveal key="item-notice">
          {/* 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じにする。 */}
          <div className="pb-9">
            <NoticeBody label={label} notice={notice} />
          </div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
