import { CirclePauseIcon, Clock3Icon, type LucideIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type { CommentIntakeNotice } from "@/shared/request-entry-text";

// 知らせの重さは、アイコンで伝える。色では分けない。
// 待っている知らせの時計は、ファクトリーの知らせの「待つ」(`waiting`)と同じアイコンにする。
const KIND_ICONS = {
  paused: CirclePauseIcon,
  waiting: Clock3Icon,
} as const satisfies Record<CommentIntakeNotice["kind"], LucideIcon>;

function KindIcon({ kind }: { kind: CommentIntakeNotice["kind"] }) {
  const Icon = KIND_ICONS[kind];
  return (
    <Icon
      aria-hidden="true"
      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
    />
  );
}

/**
 * 作業項目の詳細の、GitHub のコメントの受け取りの知らせ。「実行」のタブの、知らせの帯の下に置く。
 *
 * 止めているときは、題に何が止まっているかを、下の行に止めた訳と戻し方を出す。操作は置かない。戻すのは、上の帯の「修正依頼・質問」である。
 * 問い合わせの回数の上限で待っているときは、題に待っていることを、下の行に待つ訳と再開の時刻を出す。人は何もしなくてよいので、アイコンを時計にする。
 * 受け取っているとき(`notice` が undefined)は、枠を出さない。
 * 見た目は、知らせの帯と同じ控えめなトークンにする。色では分けない。
 * 枠の出入りは高さごと動かす。文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない枠を動かさない。
 * 読み上げの領域(`aria-live`)にはしない。止まったことは、人の出番の通知でも知らせるため。待っているのは、人の出番ではない。
 */
export function IntakeNotice({
  notice,
}: {
  notice: CommentIntakeNotice | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {notice !== undefined && (
        <HeightReveal key="intake-notice">
          {/* 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じにする。 */}
          <div className="pb-9">
            <div
              role="note"
              aria-label="GitHub のコメントの受け取り"
              className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
            >
              <StateSwap swapKey={`${notice.title} ${notice.detail}`}>
                <p className="flex items-start gap-2.5 text-pretty">
                  <KindIcon kind={notice.kind} />
                  <span className="min-w-0">
                    <Phrases text={notice.title} />
                  </span>
                </p>
                <p className="mt-1 ml-6.5 text-[13px] text-muted-foreground text-pretty">
                  <Phrases text={notice.detail} />
                </p>
              </StateSwap>
            </div>
          </div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
