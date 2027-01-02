import { Link, useMatch, useRouter } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  Clock3Icon,
  InfoIcon,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { useOnPhone } from "@/client/components/phone-mode";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { useFactoryNotice } from "@/client/features/factory/hooks/use-factory-notice";
import type { StatusLink } from "@/client/features/factory/lib/factory-status-line";
import { useIsOnRoute } from "@/client/hooks/use-is-on-route";
import { isStatsPath } from "@/client/lib/stats-path";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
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

// 下線と輪は、ほかの1行のリンクと同じ(`TEXT_LINK_CLASS_NAME`)。ここでは、文との間隔と太さを足す。
const LINK_CLASS_NAME = cn(
  "ml-1 font-medium whitespace-nowrap",
  TEXT_LINK_CLASS_NAME,
);

function leadsToSettings({ kind }: StatusLink): boolean {
  return kind === "work_settings" || kind === "general_settings";
}

// 文の後ろのリンク。すでに指す先の画面にいるときは出さない。
// デバイスでは、設定へのリンクを出さない。変えられるのは、Mac の画面だけのため。
// 名前は、行き先を示す語を付ける(docs/ui/principles.md の「設定へ移る名前」)。失敗の繰り返しは、新しい失敗のタスクの「状況」のタブへ移る。
function NoticeLink({ link }: { link: StatusLink }) {
  const isThere = useIsOnRoute((matchRoute) => {
    switch (link.kind) {
      case "work_settings":
        return matchRoute({ to: "/settings/work" }) !== false;
      case "general_settings":
        return matchRoute({ to: "/settings/general" }) !== false;
      case "stats_failures":
        return matchRoute({ to: "/stats/failures" }) !== false;
      case "item_runs":
        return (
          matchRoute({
            to: "/items/$id/runs",
            params: { id: link.workItemId },
          }) !== false
        );
    }
  });
  // 統計の中で押したときは、今の期間と絞り込みを残す。中身は知らないので、統計のルートの問い合わせを、そのまま渡す。ほかの画面では undefined で、問い合わせなしで開く。
  const statsSearch = useMatch({
    from: "/stats",
    shouldThrow: false,
    select: ({ search }) => search,
  });
  const router = useRouter();
  const onPhone = useOnPhone();
  if (isThere) return null;
  if (onPhone && leadsToSettings(link)) return null;
  switch (link.kind) {
    case "work_settings":
      return (
        <>
          {" "}
          <Link to="/settings/work" className={LINK_CLASS_NAME}>
            作業の設定を開く
          </Link>
        </>
      );
    case "general_settings":
      return (
        <>
          {" "}
          <Link to="/settings/general" className={LINK_CLASS_NAME}>
            全般の設定を開く
          </Link>
        </>
      );
    case "stats_failures":
      return (
        <>
          {" "}
          <Link
            to="/stats/failures"
            // 選んだ直後は、描いている問い合わせが古い。統計の中へ移る途中なら、押したときの移る先の問い合わせを使う。
            search={(target) =>
              isStatsPath(router.latestLocation.pathname)
                ? target
                : (statsSearch ?? {})
            }
            className={LINK_CLASS_NAME}
          >
            内訳を開く
          </Link>
        </>
      );
    case "item_runs":
      return (
        <>
          {" "}
          <Link
            to="/items/$id/runs"
            params={{ id: link.workItemId }}
            className={LINK_CLASS_NAME}
          >
            {link.label}
          </Link>
        </>
      );
  }
}

/**
 * ファクトリーの知らせ。本文の枠の最上端に、どの画面でも、どの幅でも出す。
 *
 * 出す文と重さは `factoryStatusLine` が決める。1つだけ出し、伝えることがなければ何も出さない。
 * 読み直しに失敗して、前に読めた内容を出している状態が `STALE_NOTICE_DELAY_MS` より長く続いたら、その文を先に出す(`useStaleData`)。
 * 読み直しが成功すれば、すぐ消える。
 * ファクトリーが止まっていて人の出番であることは、ボタンの脇ではなく、画面の上に置く(docs/ui/principles.md の「ファクトリーの知らせ」)。
 * 指す先があれば、文の後にリンクを置く(`NoticeLink`)。すでにその画面にいるときは出さない。
 * 更新の予約を待っている間は、取り消しがある設定の「全般」を指す。
 * サーバーが更新で止まっている間(`useUpdateOutage`)は、前の内容の文に代えて、更新中の文を出す。
 *
 * 読み上げの領域(`role="status"`)は、知らせがないときも置いたままにする。後から出た文が読み上げられるため。
 * 設定の「全般」で、「バージョン」の行が同じ更新中の文を出すときだけは、ここを読み上げない(`aria-live="off"`)。文は見えたままである。
 * 出入りは高さごと動かし、文が替わるときは、前の文を一度に置き換え、新しい文がその場で現れる。
 * 文が替わって行の数が変わるときも、高さを動かす(`HeightReveal`)。画面を開いたときに出ている知らせは、動かさない。
 * 外の枠の角丸に沿って切る。上端の地が、枠の角からはみ出さないため。
 * 解除の時刻などの書き方が変わるよう、1分ごとに描き直す。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null で、前の内容を出しているときのほかは何も出さない。
 */
export function FactoryNotice({ factory }: { factory: Factory | null }) {
  // 出す行は、離席中の幕の注記と同じ計算で決める。
  const { line, outage } = useFactoryNotice(factory);
  // 設定の「全般」では、「バージョン」の行が、同じ更新中の文を、読み上げの領域で出す。2回読み上げないよう、ここは読み上げない。
  // 文は見えたままである。ほかの知らせは、変わらず読み上げる。
  const onGeneralSettings = useIsOnRoute(
    (matchRoute) => matchRoute({ to: "/settings/general" }) !== false,
  );
  const rowSpeaks =
    onGeneralSettings &&
    (outage !== "none" || factory?.update.kind === "updating");

  return (
    <div
      role="status"
      aria-live={rowSpeaks ? "off" : "polite"}
      // 留まる上の帯は、地が上へ2px はみ出す(`HeaderBar`)。その下に、知らせの下の線が隠れないよう、帯より手前に置く。
      className="relative z-21 shrink-0 overflow-clip rounded-t-[inherit]"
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
                  "min-h-9 px-3 py-2 text-center text-note leading-5 text-balance",
                  TONE_TEXT_CLASS[line.tone],
                )}
              >
                <ToneIcon tone={line.tone} />
                {/* 単語連結子。アイコンだけが行の終わりに残らないよう、アイコンと次の文字の間では改行しない。 */}
                {"\u2060"}
                <Phrases text={line.text} />
                {line.link !== null && <NoticeLink link={line.link} />}
              </StateSwap>
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
