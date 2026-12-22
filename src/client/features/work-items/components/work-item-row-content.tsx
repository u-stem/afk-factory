import { Link, linkOptions } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { type KeyboardEvent, useId } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import { detailEntryOf } from "@/client/features/work-items/lib/investigation-result";
import {
  rowDateOf,
  type RowLead,
  rowLeadOf,
} from "@/client/features/work-items/lib/row-columns";
import {
  type SettingsTarget,
  settingsTarget,
} from "@/client/features/work-items/lib/settings-link";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { cn } from "@/client/lib/utils";
import { formatDate } from "@/shared/date-format";
import type { RowNote } from "@/shared/run-labels";

// 焦点の輪(タイトルのリンクの ::after)の角を、同じ丸みに合わせる。丸みの出どころは `TODO_ROW_CORNERS`(work-item-row.tsx)と同じ。
// 並べない区切りの箱は、箱が切るが、輪の四角い角が切られて欠けるので、同じように丸める。
const LINK_RING_CORNERS =
  "group-first/row:after:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:after:rounded-b-[calc(var(--radius-xl)-1px)]";

// 行のプロダクト名。頭文字の印は置かない。すぐ隣の名前の最初の1字と同じことを言うため。名前は1行で切り、行の高さを変えない。
function RowProduct({ product }: { product: ProductOption }) {
  return <span className="min-w-0 truncate">{product.name}</span>;
}

// タイトルの下に付け足す行。状態ごとの中身は rowNoteOf が決める。
// 実行の情報にツールチップは付けない。失敗の理由も、ここに文で出す。
// 設定の画面で解く印の文(`settingsTarget`)は、そのプロダクトの設定の画面の、リポジトリの行へのリンクにする。設定のファイルがないことと、使えない理由は、そこで見るため。
// タイトルとの間隔(pt-0.5)は、高さが動く箱(BelowFieldReveal)の中に持たせる。
function RowNoteLine({
  id,
  note,
  now,
  target,
}: {
  id: string;
  note: RowNote;
  now: number;
  target: SettingsTarget | null;
}) {
  return (
    <p
      id={id}
      className="pt-0.5 text-[13px] text-pretty text-muted-foreground tabular-nums"
    >
      {note.kind === "progress" && <ProgressNote progress={note} now={now} />}
      {note.kind === "pull_request" && (
        // 行全体を覆うタイトルのリンクより上に重ね、PR のリンクを押せるようにする。
        // 修正依頼に関わる状態(修正待ちなど)は、PR の後ろに、リンクの外の文として添える。
        <>
          <span className="relative z-10">
            <ExternalLink href={note.url}>
              <Phrases text={note.text} />
            </ExternalLink>
          </span>
          {/* 危険度が高いことは、状態の文とは別の事実なので、PR の番号のすぐ後ろに並べる。 */}
          {note.risk !== undefined && (
            <>
              {" · "}
              <Phrases text={note.risk} />
            </>
          )}
          {note.after !== undefined && (
            <>
              {" · "}
              <Phrases text={note.after} />
            </>
          )}
        </>
      )}
      {note.kind === "text" &&
        (target === null ? (
          <Phrases text={note.text} />
        ) : (
          // PR のリンクと同じく、行全体を覆うタイトルのリンクより上に重ねる。下線は、乗せたときだけ出す。
          // 設定の画面から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
          // 着いた設定の画面では、`repository` の行がフォーカスを受ける。
          // 文の後ろの設定のアイコンは、行そのものが詳細へのリンクなので、押す先が2つあると分かる手がかりにする(PR の矢印と同じ大きさと色)。
          // タイトルのリンクと同じく、Chrome の URL のドラッグを止める(draggable={false})。並べ替えのつかみと重ならないため。
          <span className="relative z-10">
            <Link
              to="/products/$id/settings"
              params={{ id: target.productId }}
              search={{ repository: target.repository ?? undefined }}
              data-arrival-focus={`/products/${target.productId}/settings`}
              draggable={false}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Phrases text={note.text} />
              <SlidersHorizontalIcon
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground"
              />
            </Link>
          </span>
        ))}
      {/* 元の Issue が変わったことは、ほかの文の後ろに、「 · 」で続ける。文はそれ自体が、読み上げの名前になる。 */}
      {note.trailing !== undefined && (
        <>
          {" · "}
          <Phrases text={note.trailing} />
        </>
      )}
    </p>
  );
}

// タイトルの左(狭い幅では番号の隣)に出すもの。何を出すかは rowLeadOf が決める。
function RowLeadLabel({ lead }: { lead: RowLead }) {
  return lead.kind === "kind" ? (
    <KindLabel kind={lead.value} />
  ) : (
    <StatusLabel status={lead.value} />
  );
}

// 行が開く、詳細のタブ。どのタブへ向けるかは `detailEntryOf` が決める。
function rowTarget(item: WorkItemSummary) {
  switch (detailEntryOf(item)) {
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id: item.id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id: item.id } });
    case "description":
      return linkOptions({ to: "/items/$id", params: { id: item.id } });
  }
}

// 行の中身。並べ替えられる行(待機中)と、ほかの区切りの行と、終了のタブの行で共有する。
// 箱の中には、順位の欄を取らない。待機中の順位は、箱の外の左(`RankNumber`)に出す。
export function RowContent({
  item,
  product,
  showProductColumn,
  note,
  now,
  link,
}: {
  item: WorkItemSummary;
  product: ProductOption | undefined;
  showProductColumn: boolean;
  note: RowNote | undefined;
  now: number;
  link: {
    describedBy?: string;
    onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  };
}) {
  const lead = rowLeadOf(item);
  const date = rowDateOf(item);
  const noteId = useId();
  // 進まない理由のある項目は、その理由と直し方がある「状況」のタブへ向ける。結果を読める調査とレビューは、結果のタブへ向ける。
  // ほかは、項目の中身がある「説明」のタブへ向ける。
  const target = rowTarget(item);
  // 付け足しの行は、リンクの説明にも結ぶ。リンクを聞いた人が、開く前に、なぜ進まないかを聞けるように。
  const describedBy = [
    link.describedBy,
    note === undefined ? undefined : noteId,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
      {/* 広い幅では種別(終わった項目では結果)をタイトルの左に、狭い幅ではタイトルの下に出す。 */}
      {/* 出さない側は display: none なので、読み上げには片方だけが届く。 */}
      <span className="hidden w-19 shrink-0 text-[13px] text-muted-foreground @md:block">
        <RowLeadLabel lead={lead} />
      </span>
      <div className="min-w-0 flex-1">
        {/* 元に戻した行と、⌥+↑↓ で動かした行へ、フォーカスを移す目印(use-delete-work-item.ts、use-work-item-order.ts)。 */}
        {/* この行の詳細から戻ったときは、この行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
        {/* リンクは行全体を覆うので、Chrome の URL のドラッグを止める(draggable={false})。 */}
        {/* タイトルは、広い幅では2行まで、狭い幅では3行まで出す。狭い幅は1行が短く、2行ではタイトルの終わりの意図が隠れるため。 */}
        <Link
          {...target}
          data-work-item-link={item.id}
          data-arrival-focus={`/items/${item.id}`}
          draggable={false}
          aria-describedby={describedBy === "" ? undefined : describedBy}
          onKeyDown={link.onKeyDown}
          className={cn(
            "line-clamp-3 font-medium text-pretty outline-none @md:line-clamp-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
            // 先頭と末尾の行では、焦点の輪の角も、箱の角の丸みに合わせる。
            LINK_RING_CORNERS,
          )}
        >
          <Phrases text={item.title} />
        </Link>
        {/* 付け足しは、狭い幅でも、番号と種別とプロダクトの行より上に置く。 */}
        {/* 読み直しで付け足しが出入りしたら(着手できない理由が後から分かったときなど)、高さごと動かす。 */}
        <BelowFieldReveal show={note !== undefined}>
          {note !== undefined && (
            <RowNoteLine
              id={noteId}
              note={note}
              now={now}
              target={settingsTarget(item)}
            />
          )}
        </BelowFieldReveal>
        {/* 狭い幅では、番号、種別(終わった項目では結果)、プロダクトを、タイトルの下の1行に並べる。 */}
        <p className="mt-0.5 flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground @md:hidden">
          <span className="shrink-0 tabular-nums">
            {formatWorkItemNumber(item.number)}
          </span>
          <span className="shrink-0">
            <RowLeadLabel lead={lead} />
          </span>
          {product !== undefined && <RowProduct product={product} />}
        </p>
      </div>
      {/* 番号は、左端の順位の隣には置かない。数字が2つ並ぶと、どちらが何か分からなくなるため。 */}
      {/* 順位と違い、項目を指す名前の一部なので、読み上げにも届ける。広い幅と狭い幅は、display: none で片方だけを出す。 */}
      <span className="hidden w-12 shrink-0 text-[13px] text-muted-foreground tabular-nums @md:block">
        {formatWorkItemNumber(item.number)}
      </span>
      {/* 広い幅では、日付の左に、幅の決まった欄として置く。 */}
      {/* 欄は、生きているプロダクトが1つ以上あるときだけ置き、名前がない行(未定)でも場所を取る。 */}
      {/* 作業項目の増減で列が出入りしないようにするため。 */}
      {showProductColumn && (
        <span className="hidden w-28 shrink-0 text-[13px] text-muted-foreground @md:flex">
          {product !== undefined && <RowProduct product={product} />}
        </span>
      )}
      {/* 日付は、終わっていない行では登録した日、終わった行では終わった日にする(rowDateOf)。今年なら年を省く。 */}
      {/* 欄の幅は、年を添えた最も長い日付(2025年12月31日)が、折り返さずに収まる長さにする。 */}
      {/* 分からない日も、欄の幅は取り、列をそろえる。 */}
      {date === null ? (
        <span className="hidden w-[6.5rem] shrink-0 @md:block" />
      ) : (
        <time
          dateTime={date}
          className="hidden w-[6.5rem] shrink-0 text-right text-[13px] whitespace-nowrap text-muted-foreground tabular-nums @md:block"
        >
          {formatDate(new Date(date), new Date(now))}
        </time>
      )}
    </div>
  );
}
