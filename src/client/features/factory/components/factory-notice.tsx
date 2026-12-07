import { Link, useMatchRoute } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  Clock3Icon,
  InfoIcon,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { factoryStatusLine } from "@/client/features/factory/lib/factory-status-line";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { cn } from "@/client/lib/utils";
import type { StatusTone } from "@/shared/idle-status";

// 重さは、アイコンと文字の濃さで伝える。色では分けない(docs/ui/principles.md の「色」)。
const TONE_ICONS = {
  action: CircleAlertIcon,
  waiting: Clock3Icon,
  notice: InfoIcon,
} as const satisfies Record<StatusTone, LucideIcon>;

const TONE_TEXT_CLASS = {
  action: "text-foreground",
  waiting: "text-muted-foreground",
  notice: "text-muted-foreground",
} as const satisfies Record<StatusTone, string>;

// アイコンは、文の1行目の中に置く(行の先頭の文字として)。文が折り返しても、アイコンは1行目の文と並ぶ。
// 箱の左端に離して置くと、中央に寄せた文から離れる。
function ToneIcon({ tone }: { tone: StatusTone }) {
  const Icon = TONE_ICONS[tone];
  return (
    <Icon
      aria-hidden="true"
      className="mr-2 inline-block size-4 align-text-bottom"
    />
  );
}

/**
 * ファクトリーの知らせ。本文の枠の最上端に、どの画面でも、どの幅でも出す。
 *
 * 出す文と重さは `factoryStatusLine` が決める。1つだけ出し、伝えることがなければ何も出さない。
 * ファクトリーが止まっていて人の出番であることは、ボタンの脇ではなく、画面の上に置く(docs/ui/principles.md の「ファクトリーの知らせ」)。
 * 指す先があれば、文の後に「エージェントの設定を開く」のリンクを置く。すでにその画面にいるときは出さない。
 *
 * 読み上げの領域(`role="status"`)は、知らせがないときも置いたままにする。後から出た文が読み上げられるため。
 * 出入りは高さごと動かし、文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 文が替わって行の数が変わるときも、高さを動かす(`HeightReveal`)。画面を開いたときに出ている知らせは、動かさない。
 * 外の枠の角丸に沿って切る。上端の地が、枠の角からはみ出さないため。
 * 解除の時刻などの書き方が変わるよう、1分ごとに描き直す。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null で、何も出さない。
 */
export function FactoryNotice({ factory }: { factory: Factory | null }) {
  // 解除の時刻が今日かの判断に使う。時刻の表示は1分ごとに替える。
  const now = useMinuteClock(true);
  const matchRoute = useMatchRoute();
  const line =
    factory === null ? null : factoryStatusLine(factory, new Date(now));
  const link =
    line !== null &&
    line.link !== null &&
    matchRoute({ to: line.link.to }) === false
      ? line.link
      : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 overflow-clip rounded-t-[inherit]"
    >
      <AnimatePresence initial={false}>
        {line !== null && (
          <HeightReveal key="notice">
            {/* 地は、一覧の行の中の帯(`RowNotice`)と同じ控えめな濃さにする。ライトでも帯と分かり、ダークで重く見えない。 */}
            <div className="border-b border-border bg-muted/50">
              {/* 文が替わったら、アイコンと文を一緒に置き換える。行き先の有無では作り直さない(設定を開いたときに、文が点滅しないため)。 */}
              {/* 左右の余白は、上の帯(アプリの枠の `header`)と同じにする。 */}
              <StateSwap
                as="p"
                swapKey={line.text}
                className={cn(
                  "min-h-9 px-3 py-2 text-center text-[13px] leading-5 text-balance",
                  TONE_TEXT_CLASS[line.tone],
                )}
              >
                <ToneIcon tone={line.tone} />
                {/* 単語連結子。アイコンだけが行の終わりに残らないよう、アイコンと次の文字の間では改行しない。 */}
                {"\u2060"}
                <Phrases text={line.text} />
                {link !== null && (
                  <>
                    {" "}
                    <Link
                      to={link.to}
                      className="ml-1 rounded-sm font-medium whitespace-nowrap text-foreground underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      エージェントの設定を開く
                    </Link>
                  </>
                )}
              </StateSwap>
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
