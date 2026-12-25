import { Link } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { scheduledCheckResultTexts } from "@/client/features/products/lib/scheduled-check-form";
import { HEIGHT_REVEAL } from "@/client/lib/motion";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

/**
 * 定期の確認の、開いた行の中の「最近の結果」。新しい順に、時刻と結果を並べる。
 *
 * 作業項目を足した回には、その項目へのリンクを添える。項目を消していれば、結果だけを出す。
 * 開いている間に増えた結果は、高さごと入れて、下の操作と行を飛ばさない。
 */
export function ScheduledCheckResults({
  results,
}: {
  results: ScheduledCheckRow["results"];
}) {
  const texts = scheduledCheckResultTexts(results, new Date());
  return (
    <div className="min-w-0 text-[13px]">
      <dt className="text-muted-foreground">最近の結果</dt>
      <dd className="mt-1 leading-5">
        {texts.length === 0 ? (
          "まだ流していません"
        ) : (
          <ol className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4">
            <AnimatePresence initial={false}>
              {texts.map(({ id, at, text, workItem }) => (
                <m.li
                  key={id}
                  // はみ出しは切るが、切る縁を外へ広げ、リンクの焦点の輪を切らない。
                  className="col-span-2 grid grid-cols-subgrid overflow-clip [overflow-clip-margin:4px]"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={HEIGHT_REVEAL}
                >
                  <span className="text-muted-foreground tabular-nums">
                    {at}
                  </span>
                  <span className="min-w-0 text-pretty">
                    <Phrases text={text} />
                    {workItem !== null && (
                      <>
                        {" "}
                        <Link
                          to="/items/$id"
                          params={{ id: workItem.id }}
                          // リンクだけを順に読むと、番号だけでは、何の番号かが分からないため。
                          aria-label={`作業項目 ${workItem.text}`}
                          className={TEXT_LINK_CLASS_NAME}
                        >
                          {workItem.text}
                        </Link>
                      </>
                    )}
                  </span>
                </m.li>
              ))}
            </AnimatePresence>
          </ol>
        )}
      </dd>
    </div>
  );
}
