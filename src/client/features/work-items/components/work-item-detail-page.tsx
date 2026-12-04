import { Link } from "@tanstack/react-router";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useMemo } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { Phrases } from "@/client/components/phrases";
import { ProductMark } from "@/client/components/product-mark";
import { RepositoryLink } from "@/client/components/repository-link";
import { Button } from "@/client/components/ui/button";
import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { EditWorkItemDialog } from "@/client/features/work-items/components/edit-work-item-dialog";
import { FailureDetails } from "@/client/features/work-items/components/failure-details";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { RunHistory } from "@/client/features/work-items/components/run-history";
import { RunProgress } from "@/client/features/work-items/components/run-progress";
import { useDeleteWorkItem } from "@/client/features/work-items/hooks/use-delete-work-item";
import { formatDateTime } from "@/client/features/work-items/lib/date-time";
import { startBlockerText } from "@/client/features/work-items/lib/run-labels";
import {
  costText,
  currentRunOf,
  elapsedMs,
  type RunLimits,
  showsRunHistory,
  timeText,
} from "@/client/features/work-items/lib/run-summary";
import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import { showsRepositoryField } from "@/client/features/work-items/lib/work-item-repository";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import type { ScreenLink } from "@/client/lib/back-target";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 直前の画面がわからないとき(直接開いたときなど)に、「戻る」で移る上の階層。
const WORK_ITEMS: ScreenLink = { title: "作業項目", href: "/" };

// ラベルと値は、どちらも同じ最小の高さで中央に置く。値が折り返したとき、ラベルは 1 行目にそろう。
function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="flex min-h-7 items-center text-muted-foreground">
        {label}
      </dt>
      <dd className="flex min-h-7 items-center">{children}</dd>
    </>
  );
}

// 属するプロダクト。生きているプロダクトがなければ、行ごと出さない(productAttribute)。
// 名前は、そのプロダクトのページへのリンクにする。印は飾りで、リンクの名前はプロダクトの名前になる。
function ProductProperty({
  productId,
  products,
}: {
  productId: string | null;
  products: readonly ProductOption[];
}) {
  const attribute = productAttribute(productId, products);
  if (attribute.kind === "hidden") return null;
  return (
    <Property label="プロダクト">
      {attribute.kind === "unassigned" ? (
        <span className="text-muted-foreground">未定</span>
      ) : (
        <Link
          to="/products/$id"
          params={{ id: attribute.product.id }}
          className="group inline-flex min-w-0 items-center gap-1.5 rounded-sm font-medium text-pretty outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ProductMark name={attribute.product.name} size="sm" />
          {/* 下線は名前にだけ引く。リンクに引くと、印の中の文字にまで届くため。 */}
          <span className="underline-offset-4 group-hover:underline">
            <Phrases text={attribute.product.name} />
          </span>
        </Link>
      )}
    </Property>
  );
}

// 今の実行の属性。上限は今の設定の値で、ファクトリーの状態が読めていなければ省く。
// 時間と金額は、数字が変わっても周りがずれないよう、桁の幅をそろえる。
function RunProperties({
  run,
  limits,
  now,
}: {
  run: Run;
  limits: RunLimits | undefined;
  now: number;
}) {
  return (
    <>
      <Property label="段階">
        <RunProgress run={run} fixLimit={limits?.fixLimit} />
      </Property>
      <Property label="時間">
        <span className="tabular-nums">
          <Phrases
            text={timeText(elapsedMs(run, now), limits?.timeLimitMinutes)}
          />
        </span>
      </Property>
      <Property label="金額">
        <span className="tabular-nums">
          <Phrases text={costText(run.costUsd, limits?.budgetUsd)} />
        </span>
      </Property>
      {run.prNumber !== null && run.prUrl !== null && (
        <Property label="PR">
          <ExternalLink href={run.prUrl}>
            <span className="tabular-nums">#{run.prNumber}</span>
          </ExternalLink>
        </Property>
      )}
    </>
  );
}

// ラベルの列の幅は、いちばん長いラベルに合わせる。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
function Properties({
  item,
  products,
  run,
  limits,
  now,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  run: Run | undefined;
  limits: RunLimits | undefined;
  now: number;
}) {
  const blocker = startBlockerText(item);
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-6 gap-y-1 text-[13px]">
      <Property label="番号">
        <span className="tabular-nums">
          {formatWorkItemNumber(item.number)}
        </span>
      </Property>
      <Property label="種別">
        <KindLabel kind={item.kind} />
      </Property>
      <Property label="状態">
        <div className="min-w-0">
          {/* 状態の行は、ほかの値と同じ高さにし、ラベルと中央をそろえる。下に理由を添えても、ずれないため。 */}
          <div className="flex min-h-7 items-center">
            <StatusLabel status={item.status} />
          </div>
          {/* 待機中で着手できないときは、その理由を状態の下に添える。 */}
          {blocker !== undefined && (
            <p className="pb-1 text-pretty text-muted-foreground">
              <Phrases text={blocker} />
            </p>
          )}
        </div>
      </Property>
      {run !== undefined && (
        <RunProperties run={run} limits={limits} now={now} />
      )}
      <ProductProperty productId={item.productId} products={products} />
      {/* リポジトリが1つのプロダクトでは、それに決まるので出さない。入力の欄と揃える。 */}
      {showsRepositoryField(item.productId, products) && (
        <Property label="リポジトリ">
          {item.repository === null ? (
            <span className="text-muted-foreground">未定</span>
          ) : (
            <RepositoryLink fullName={item.repository} />
          )}
        </Property>
      )}
      <Property label="登録日時">
        <time dateTime={item.createdAt} className="tabular-nums">
          {formatDateTime(new Date(item.createdAt))}
        </time>
      </Property>
      {showsUpdatedAt(item.createdAt, item.updatedAt, formatDateTime) && (
        <Property label="更新日時">
          <time dateTime={item.updatedAt} className="tabular-nums">
            {formatDateTime(new Date(item.updatedAt))}
          </time>
        </Property>
      )}
    </dl>
  );
}

/**
 * 作業項目の詳細の画面(`/items/$id`)。
 *
 * 説明は Markdown として出す。生の HTML は解釈せず、リンクと画像を絞る(`MarkdownBody`)。
 * 上の帯の右端の「編集」から、追加と同じ形のダイアログで直す。
 * 「…」のメニューと ⌘K から、確認なしで消す。戻すのは、トーストの「元に戻す」である。
 * 実行があれば、属性の欄に今の実行の段階、時間、金額、PR を、本文の下に失敗の詳細と実行の履歴を出す。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param limits 実行の上限。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 */
export function WorkItemDetailPage({
  item,
  runs,
  products,
  limits,
}: {
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  limits: RunLimits | undefined;
}) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、項目 A の入力のまま項目 B へ移り、保存で B を A の内容で上書きしうる。
  return (
    <WorkItemDetailView
      key={item.id}
      item={item}
      runs={runs}
      products={products}
      limits={limits}
    />
  );
}

function WorkItemDetailView({
  item,
  runs,
  products,
  limits,
}: {
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  limits: RunLimits | undefined;
}) {
  const run = currentRunOf(item.status, runs);
  // 時計は、進んでいる実行の時間を出すときだけ動かす。
  const now = useMinuteClock(runs.some(({ result }) => result === "running"));
  const edit = useScreenDialog();
  const reduceMotion = usePrefersReducedMotion();
  const deleteItem = useDeleteWorkItem(item);
  const commands = useMemo<PageCommandGroup>(
    () => ({
      heading: "この項目",
      commands: [
        {
          id: "delete",
          label: "この項目を削除",
          icon: Trash2Icon,
          keywords: ["削除", "delete"],
          onSelect: deleteItem,
        },
      ],
    }),
    [deleteItem],
  );

  return (
    <>
      <Page
        back={WORK_ITEMS}
        title={item.title}
        aside={
          <Properties
            item={item}
            products={products}
            run={run}
            limits={limits}
            now={now}
          />
        }
        commands={commands}
        toolbar={
          // 項目全体への操作なので、タイトルの列ではなく、上の帯に小さく置く。どの幅でも「編集」の文字を出す。
          <div className="flex items-center gap-1">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className={cn("text-[13px]", MOTION_BUTTON_TRANSITION)}
            >
              <m.button
                type="button"
                onClick={() => edit.setOpen(true)}
                {...tapMotion(reduceMotion)}
              >
                <PencilIcon className="size-3.5 text-muted-foreground" />
                編集
              </m.button>
            </Button>
            {/* 削除を選ぶと一覧へ移る。消した項目の行はもう一覧にないので、フォーカスは一覧の見出しへ移る。 */}
            <MoreActionsMenu
              label="その他の操作"
              actions={[
                {
                  id: "delete",
                  label: "削除",
                  icon: Trash2Icon,
                  destructive: true,
                  onSelect: deleteItem,
                },
              ]}
            />
          </div>
        }
      >
        {/* 説明が画面の主な中身なので、「説明」の見出しは付けない。 */}
        {item.description === "" ? (
          <p className="text-[15px] text-muted-foreground">
            説明はありません。
          </p>
        ) : (
          <MarkdownBody source={item.description} />
        )}
        {run?.result === "failed" && <FailureDetails run={run} />}
        {showsRunHistory(runs) && <RunHistory runs={runs} now={now} />}
      </Page>
      {/* 開閉の状態はこの画面が持つ。画面を移ると、部品ごと外れて閉じる。 */}
      <EditWorkItemDialog item={item} products={products} dialog={edit} />
    </>
  );
}
