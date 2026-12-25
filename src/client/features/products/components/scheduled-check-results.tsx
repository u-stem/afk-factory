import { Link } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { scheduledCheckResultTexts } from "@/client/features/products/lib/scheduled-check-form";
import { HEIGHT_REVEAL } from "@/client/lib/motion";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

/**
 * 定期の確認の、開いた行の中の「最近の結果」。新しい順に、時刻と結果を並べる。
 *
 * 流し方を決めていない行では、項目ごと出さない。設定を削除した確認は、流したことがあっても、結果を読めないため。
 * 作業項目を足した回には、その項目へのリンクを添える。項目を消していれば、結果だけを出す。
 * 開いている間の出入りは、高さごと動かして、下の操作と行を飛ばさない。
 * 上の項目との間(8px)は、中に持つ。外に持つと、高さ 0 でも間が残る。並べる側は、`gap-2` の flex の縦並びにする。
 */
export function ScheduledCheckResults({
  row: { setting, results },
}: {
  row: Pick<ScheduledCheckRow, "setting" | "results">;
}) {
  return (
    <AnimatePresence initial={false}>
      {setting !== null && (
        <m.div
          className="-mt-2 min-w-0 overflow-clip text-[13px] [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          <dt className="pt-2 text-muted-foreground">最近の結果</dt>
          <dd className="mt-1 leading-5">
            <ResultList results={results} />
          </dd>
        </m.div>
      )}
    </AnimatePresence>
  );
}

function ResultList({ results }: Pick<ScheduledCheckRow, "results">) {
  const texts = scheduledCheckResultTexts(results, new Date());
  return (
    <>
      {/* 最初の結果が出るときに、行の高さを動かすため、0件でも一覧を外さない。0件の一覧は、読み上げから外す(empty:hidden)。 */}
      <BelowFieldReveal show={texts.length === 0}>
        まだ流していません
      </BelowFieldReveal>
      {/* 印を消した grid の一覧は、WebKit で一覧の意味を失う。role で戻す。 */}
      <ol
        role="list"
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 empty:hidden"
      >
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
              <span className="text-muted-foreground tabular-nums">{at}</span>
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
    </>
  );
}
