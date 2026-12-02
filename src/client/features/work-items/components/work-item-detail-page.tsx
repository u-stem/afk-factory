import { Link } from "@tanstack/react-router";
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useMemo, useRef, useState } from "react";

import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
} from "@/client/components/ui/breadcrumb";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { EditWorkItemDialog } from "@/client/features/work-items/components/edit-work-item-dialog";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { useDeleteWorkItem } from "@/client/features/work-items/hooks/use-delete-work-item";
import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";
import { focusMainHeading } from "@/client/hooks/use-main-heading-focus";
import { usePointerPress } from "@/client/hooks/use-pointer-press";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  MOTION_BUTTON_TRANSITION,
  TAP_SCALE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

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

const formatDateTime = (date: Date) => dateTimeFormat.format(date);

// ラベルの列の幅は、いちばん長いラベルに合わせる。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
function Properties({ item }: { item: WorkItemDetail }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-6 gap-y-1 text-[13px]">
      <Property label="種別">
        <KindLabel kind={item.kind} />
      </Property>
      <Property label="状態">
        <StatusLabel status={item.status} />
      </Property>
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

// 今の画面(タイトル)は含めず、親の階層で終える。タイトルは見出しが示すので、繰り返さない。
function ItemBreadcrumb() {
  return (
    <Breadcrumb aria-label="パンくず">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <Link to="/">作業項目</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

// 中身が1つでもメニューにする。確認を出さないので、誤って押さないための1手になるため。
// 削除を選ぶと画面を移るので、フォーカスは移った先の見出しへ移る。
function MoreActionsMenu({ onDelete }: { onDelete: () => void }) {
  const reduceMotion = usePrefersReducedMotion();
  const { pressed, onPointerDown } = usePointerPress(reduceMotion);
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/*
        `whileTap` は使わず、本物のポインターで押している間だけ、同じ縮みを `animate` で付ける。
        `whileTap` は Enter を pointerdown に置き換え、Radix がそれをポインターの操作と読む。
        すると、Enter で開いても最初の項目にフォーカスが移らない。
        `transition` は渡さず、`tapMotion` と同じ、motion の大きさの既定のばねに任せる。
      */}
      <DropdownMenuTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          aria-label="その他の操作"
          className={cn("text-muted-foreground", MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            type="button"
            animate={{ scale: pressed ? TAP_SCALE : 1 }}
            onPointerDown={onPointerDown}
          >
            <EllipsisIcon />
          </m.button>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {/*
          閉じる動き(約 150 ms)の間も「削除」はフォーカスを持ち、Esc の直後の Space や Enter でも選ばれてしまう。
          削除は確認を出さないので、閉じ始めてからの選択は無視する。
        */}
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            if (!open) {
              return;
            }
            onDelete();
          }}
        >
          <Trash2Icon />
          削除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 作業項目の詳細の画面(`/items/$id`)。
 *
 * 説明は Markdown として出す。生の HTML は解釈せず、リンクと画像を絞る(`MarkdownBody`)。
 * 上の帯の右端の「編集」から、追加と同じ形のダイアログで直す。
 * 「…」のメニューと ⌘K から、確認なしで消す。戻すのは、トーストの「元に戻す」である。
 */
export function WorkItemDetailPage({ item }: { item: WorkItemDetail }) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、項目 A の入力のまま項目 B へ移り、保存で B を A の内容で上書きしうる。
  return <WorkItemDetailView key={item.id} item={item} />;
}

function WorkItemDetailView({ item }: { item: WorkItemDetail }) {
  const [editOpen, setEditOpen] = useState(false);
  const editButton = useRef<HTMLButtonElement | null>(null);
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
        breadcrumb={<ItemBreadcrumb />}
        title={item.title}
        aside={<Properties item={item} />}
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
                ref={editButton}
                type="button"
                onClick={() => setEditOpen(true)}
                {...tapMotion(reduceMotion)}
              >
                <PencilIcon className="size-3.5 text-muted-foreground" />
                編集
              </m.button>
            </Button>
            <MoreActionsMenu onDelete={deleteItem} />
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
      </Page>
      {/* 開閉の状態はこの画面が持つ。画面を移ると、部品ごと外れて閉じる。 */}
      <EditWorkItemDialog
        item={item}
        open={editOpen}
        onOpenChange={setEditOpen}
        returnFocus={() => {
          const button = editButton.current;
          if (button?.isConnected) {
            button.focus({ preventScroll: true });
            return;
          }
          focusMainHeading();
        }}
      />
    </>
  );
}
