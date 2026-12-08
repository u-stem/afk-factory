import { m, useIsPresent } from "motion/react";
import { useId } from "react";

import { Button } from "@/client/components/ui/button";
import { SetupDraftBody } from "@/client/features/work-items/components/setup-draft-body";
import {
  SETUP_APPROVE_TEXT,
  SETUP_DRAFT_HEADING,
} from "@/client/features/work-items/lib/setup-draft-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import type { RunSetup } from "@/shared/api-types";

/**
 * 実行のタブの「設定の案」の節。初期設定の項目が、承認を待って一時停止している間だけ出す。
 *
 * 知らせの帯の下、回の並びの上に置く。「ワークフローの変更」の節と同じ置き方である(docs/ui/detail.md の「設定の案」)。
 * 見出しの行の右に、塗ったボタンの「承認…」を1つだけ置く。承認のダイアログは、承認を待つ間の主な操作で、ページで塗ったボタンはこれだけである。
 * 見出しの行の下は、頭の文、戻った理由(確かめが通らずに戻ってきた実行だけ)、案の本体の順に並べる。頭の文を、エージェントの文より先に出すため。
 * 案の本体は、判断が要る点、コマンド(全文、出どころ、理由)、入れなかったコマンド、PR のテンプレート、人の確認が要るパス、`CLAUDE.md` の全文の順に、1つも省かずに出す。
 * 承認した後、再開するまでの間は、ボタンを出さない。承認した中身は、「直したもの」の印と一緒に出る。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param setup 実行の、設定の案の記録。
 * @param onApprove 「承認…」が押されたときに呼ぶ。承認のダイアログを開く。
 */
export function SetupDraftSection({
  setup,
  onApprove,
}: {
  setup: RunSetup;
  onApprove: () => void;
}) {
  const headingId = useId();
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じ。
    <section
      aria-labelledby={headingId}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="pb-9"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={headingId} className="text-sm font-medium">
          {SETUP_DRAFT_HEADING}
        </h2>
        {!setup.approved && (
          <Button asChild className={MOTION_BUTTON_TRANSITION}>
            <m.button
              type="button"
              data-setup-approve=""
              onClick={onApprove}
              {...tapMotion(reduceMotion)}
            >
              {SETUP_APPROVE_TEXT}
            </m.button>
          </Button>
        )}
      </div>
      <SetupDraftBody setup={setup} />
    </section>
  );
}
