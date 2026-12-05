import { AnimatePresence, m } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { SELECTION_FADE } from "@/client/lib/motion";

/**
 * 作業項目の詳細の、知らせの枠。項目が進まない理由(失敗、一時停止、着手できない)を、状態のアイコンと文で出す。
 *
 * `text` は進まない理由の文(`stallReasonText`)で、undefined なら枠を出さない。`status` は、枠のアイコンに使う。
 * タブの並びの下、タブの本文の上に置く。詳細のルートが持ち、タブを移っても作り直さない。
 * 枠の出入りは高さごと動かす。文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 文の行の数が変わるときも、高さを動かす(`HeightReveal`)。
 * 画面を開いたときと読み直したときは、変わっていない枠を動かさない。
 * 読み上げの領域(`aria-live`)にはしない。状態の変化をトーストで知らせないのと同じく、戻ったときに見れば足りるため。
 * 後から、CI の理由と、プロダクトの設定へ移る操作を、この枠に足す(Issue #40)。
 */
export function StallNotice({
  status,
  text,
}: {
  status: WorkItemStatus;
  text: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {text !== undefined && (
        <HeightReveal key="notice">
          {/* タブの並びとの間(pt-9)は、高さが動く箱の中に持たせる。タブの並びから本文までの間と同じにする。 */}
          <div className="pt-9">
            {/* 見出しを持たないので、読み上げの名前を付ける。aria-label を付けられるよう、役割を note にする。 */}
            {/* 背景と枠線は、失敗の出力の箱と同じ控えめなトークンにする。色では区別しない。 */}
            <div
              role="note"
              aria-label="進まない理由"
              className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
            >
              {/* 状態か文が替わったら、アイコンと文を一緒に置き換える(key が両方)。 */}
              <m.p
                key={`${status} ${text}`}
                className="flex items-start gap-2.5 text-pretty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={SELECTION_FADE}
              >
                <StatusIcon
                  status={status}
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
                {/* 理由の文は `.afk-factory/config.json` のようなパスを含むので、`/` の後で折る。 */}
                <span className="min-w-0">
                  <Phrases text={text} breakPaths />
                </span>
              </m.p>
            </div>
          </div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
