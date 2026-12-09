import { CirclePauseIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type { COMMENT_INTAKE_NOTICES } from "@/shared/request-entry-text";

/** 受け取りを止めている理由の文。題と、止めた訳と戻し方を書いた説明からなる。 */
type Notice =
  (typeof COMMENT_INTAKE_NOTICES)[keyof typeof COMMENT_INTAKE_NOTICES];

/**
 * 作業項目の詳細の、GitHub のコメントの受け取りを止めている知らせ。「実行」のタブの、知らせの帯の下に置く。
 *
 * 題に何が止まっているかを、下の行に止めた訳と戻し方を出す。操作は置かない。戻すのは、上の帯の「修正依頼・質問」である。
 * 受け取っているとき(`notice` が undefined)は、枠を出さない。
 * 見た目は、知らせの帯と同じ控えめなトークンにする。色では分けない。
 * 枠の出入りは高さごと動かす。文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない枠を動かさない。
 * 読み上げの領域(`aria-live`)にはしない。止まったことは、人の出番の通知でも知らせるため。
 */
export function IntakeNotice({ notice }: { notice: Notice | undefined }) {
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
                  <CirclePauseIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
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
