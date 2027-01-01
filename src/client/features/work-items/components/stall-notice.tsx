import { createLink } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { HeightReveal } from "@/client/components/height-reveal";
import { useOnPhone } from "@/client/components/phone-mode";
import { StateSwap } from "@/client/components/state-swap";
import { TextParts } from "@/client/components/text-parts";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { RereviewButton } from "@/client/features/work-items/components/rereview-button";
import type { SettingsTarget } from "@/client/features/work-items/lib/settings-link";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { partsKey, type TextPart } from "@/client/lib/text-parts";
import { cn } from "@/client/lib/utils";

const MotionLink = createLink(m.a);

// プロダクトの設定への行き方。デバイスの入口は設定を変える操作を断るので、デバイスでは、Mac の画面で開くことを伝える。
// 広い幅では文と同じ行の右端に、狭い幅では下の行の、文の左端(アイコンと隙間の分だけ右)に置く。
function SettingsWay({ target }: { target: SettingsTarget }) {
  const reduceMotion = usePrefersReducedMotion();
  if (useOnPhone()) {
    return (
      <p className="font-medium max-sm:ml-6.5">
        <WrappedText text="Mac の画面で、プロダクトの設定を開いてください。" />
      </p>
    );
  }
  // 設定の画面から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
  // 着いた設定の画面では、`repository` の行がフォーカスを受ける。
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className={cn("max-sm:ml-6.5", MOTION_BUTTON_TRANSITION)}
    >
      <MotionLink
        to="/products/$id/settings"
        params={{ id: target.productId }}
        search={{ repository: target.repository ?? undefined }}
        data-arrival-focus={`/products/${target.productId}/settings`}
        {...tapMotion(reduceMotion)}
      >
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" />
        プロダクトの設定を開く
      </MotionLink>
    </Button>
  );
}

/**
 * タスクの詳細の、知らせの帯。タスクが進まない理由(失敗、一時停止、着手できない、ファクトリーが決めた中止)と、変更不要で完了にした理由を、状態のアイコンと文で出す。
 *
 * `text` は進まない理由の文(`stallReasonText`)で、undefined なら枠を出さない。`status` は、枠のアイコンに使う。
 * 変更不要で完了にしたタスクと、PR が終わって完了にしたレビューのタスクでは、完了の理由の文(`doneReasonText`)を出す。
 * 再レビューを待つタスクでは、待っていることの文(`rereviewPendingText`)を出す。
 * `advice` があれば、文の下に、控えめな色で1行足す。失敗したタスクで、人がすること(`failureAdviceOf`)に使う。
 * 読み上げの名前(`label`)は、文の種類で変える。「進まない理由」「完了の理由」「再レビューの待ち」のどれかである。
 * `items` があれば、文の下に1行ずつ黒丸を付けて並べる(`BulletList`)。設定のファイルが壊れているときの、誤りの場所に使う(`configIssueText`)。
 * 項目は文の片の並びで、名前の片はコードの字体で出す(`TextParts`)。
 * `omittedText` があれば、並びの最後に、控えめな色の1行として足す。並べきれなかった誤りの場所の数に使う(`omittedConfigIssuesText`)。
 * `target` があれば、文の後に「プロダクトの設定を開く」を置き、そのプロダクトの設定の画面の、リポジトリの行へ移る。設定の画面で解く印のときだけ渡す(`settingsTarget`)。
 * デバイスでは、その代わりに、Mac の画面で開くことを文で伝える。
 * `rereviewItemId` があれば、同じ場所に「もう一度レビューする」を置き、そのタスクの再レビューを頼む。サーバーが頼めると決めたときだけ渡す(`rereviewRequestable`)。
 * 状況のタブの本文の先頭、回の並びの上に置く。説明のタブには出さない。
 * 枠の出入りは高さごと動かす。文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 文の行の数が変わるときも、高さを動かす(`HeightReveal`)。
 * 画面を開いたときと読み直したときは、変わっていない枠を動かさない。
 * 読み上げの領域(`aria-live`)にはしない。状態の変化をトーストで知らせないのと同じく、戻ったときに見れば足りるため。
 */
export function StallNotice({
  status,
  text,
  advice,
  label,
  items,
  omittedText,
  target,
  rereviewItemId,
}: {
  status: WorkItemStatus;
  text: string | undefined;
  advice: string | undefined;
  label: string;
  items: readonly (readonly TextPart[])[];
  omittedText: string | undefined;
  target: SettingsTarget | null;
  rereviewItemId: string | null;
}) {
  return (
    <AnimatePresence initial={false}>
      {text !== undefined && (
        <HeightReveal key="notice">
          {/* 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。タブの並びから本文までの間と同じにする。 */}
          <div className="pb-9">
            {/* 見出しを持たないので、読み上げの名前を付ける。aria-label を付けられるよう、役割を note にする。 */}
            {/* 背景と枠線は、失敗の出力の箱と同じ控えめなトークンにする。色では区別しない。 */}
            <div
              role="note"
              aria-label={label}
              className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
            >
              {/* 状態、文、移る先のどれかが替わったら、アイコンと文と操作を一緒に置き換える。 */}
              <StateSwap
                swapKey={`${status} ${text} ${advice ?? ""} ${items.map(partsKey).join("\u0001")} ${omittedText ?? ""} ${target?.productId ?? ""} ${target?.repository ?? ""} ${rereviewItemId ?? ""}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-2"
              >
                {/* 狭い幅では、文とタスクの並びに行の幅をすべて取らせ、操作を下の行に送る。 */}
                <div className="min-w-0 flex-1 max-sm:basis-full">
                  <p className="flex items-start gap-2.5 text-pretty">
                    <StatusIcon
                      status={status}
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                    {/* 理由の文は `.afktory/config.json` のようなパスを含むので、`/` の後で折る。 */}
                    <span className="min-w-0">
                      <WrappedText text={text} breakPaths />
                    </span>
                  </p>
                  {advice !== undefined && (
                    <p className="mt-1 ml-6.5 text-pretty text-muted-foreground">
                      <WrappedText text={advice} />
                    </p>
                  )}
                  {items.length > 0 && (
                    // 並びの左端は、文の左端に揃える(アイコンと隙間の分、16px + 10px だけ右)。黒丸はその左端から始まる。
                    <div className="mt-2 ml-6.5">
                      <BulletList>
                        {items.map((item, index) => (
                          // 同じ項目の並びからは、いつも同じ並びになるので、位置を key にしてよい。
                          <BulletItem key={`${index}-${partsKey(item)}`}>
                            <TextParts parts={item} />
                          </BulletItem>
                        ))}
                        {omittedText !== undefined && (
                          // 誤りの場所ではなく、並びの続きの数なので、場所の行と色で分ける。
                          <BulletItem>
                            <span className="text-muted-foreground">
                              {omittedText}
                            </span>
                          </BulletItem>
                        )}
                      </BulletList>
                    </div>
                  )}
                </div>
                {rereviewItemId !== null && (
                  // 置き場所は、下の「プロダクトの設定を開く」と同じである。完了のタスクは設定の画面で解く印を持たないので、2つは並ばない。
                  <div className="max-sm:ml-6.5">
                    <RereviewButton itemId={rereviewItemId} />
                  </div>
                )}
                {target !== null && <SettingsWay target={target} />}
              </StateSwap>
            </div>
          </div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
